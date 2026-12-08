#!/usr/bin/env python3
"""Wake OpenCode sessions when Forgejo has new work for them.

Run by a one-minute OpenCode automation (shell action, no model). It exits
immediately during DeepSeek peak-pricing hours and when there is nothing new.

State is kept outside the repository because it is machine specific.
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

FORGEJO = os.environ.get("FORGEJO_URL", "http://127.0.0.1:8420")
REPO = "logistics/logistics-tms"
ARCHITECT = "logistics-architect"
STATE_DIR = Path.home() / ".local" / "state" / "logistics-agents"
STATE_FILE = STATE_DIR / "dispatch.json"
LOCK_FILE = STATE_DIR / "dispatch.lock"
CREDENTIALS = Path.home() / ".config" / "logistics-agents" / "credentials.env"
PEAK_TZ = ZoneInfo("Asia/Shanghai")

# agent login -> session title
SESSIONS = {
    ARCHITECT: "logistics:architect",
    "logistics-agent-mdm": "logistics:mdm",
    "logistics-agent-orders": "logistics:orders",
    "logistics-agent-inbound": "logistics:inbound",
    "logistics-agent-outbound": "logistics:outbound",
    "logistics-agent-transport": "logistics:transport",
    "logistics-agent-tracking": "logistics:tracking",
    "logistics-agent-billing": "logistics:billing",
    "logistics-agent-ui-kit": "logistics:ui-kit",
    "logistics-agent-i18n": "logistics:i18n",
    "logistics-agent-ui-admin-core": "logistics:ui-admin-core",
    "logistics-agent-ui-admin-ops": "logistics:ui-admin-ops",
    "logistics-agent-ui-customer": "logistics:ui-customer",
}


def in_peak_window(now: datetime | None = None) -> bool:
    current = (now or datetime.now(PEAK_TZ)).astimezone(PEAK_TZ)
    if current.weekday() >= 5:
        return False
    hour = current.hour
    return 9 <= hour < 12 or 14 <= hour < 18


def read_token() -> str:
    for line in CREDENTIALS.read_text().splitlines():
        if line.startswith(f"{ARCHITECT}_TOKEN="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("architect token not found")


def forgejo(path: str) -> object:
    request = urllib.request.Request(
        f"{FORGEJO}/api/v1/repos/{REPO}{path}",
        headers={"Authorization": f"token {read_token()}", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        print(f"[dispatch] forgejo {path} -> {error.code}", file=sys.stderr)
        return None
    except Exception as error:  # network hiccup: next run retries
        print(f"[dispatch] forgejo {path} failed: {error}", file=sys.stderr)
        return None


def opencode(*args: str) -> dict | None:
    try:
        result = subprocess.run(
            ["opencode", "api", *args],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if result.returncode != 0:
            print(f"[dispatch] opencode {args[0]} failed: {result.stderr[:300]}", file=sys.stderr)
            return None
        text = result.stdout.strip()
        return json.loads(text) if text else None
    except Exception as error:
        print(f"[dispatch] opencode error: {error}", file=sys.stderr)
        return None


def session_ids() -> dict[str, str]:
    payload = opencode("get", "/api/session?limit=200")
    if not payload:
        return {}
    mapping: dict[str, str] = {}
    for session in payload.get("data", []):
        title = session.get("title")
        if title in SESSIONS.values() and title not in mapping:
            mapping[title] = session["id"]
    return mapping


def notify(ids: dict[str, str], login: str, key: str, text: str) -> None:
    title = SESSIONS.get(login)
    session_id = ids.get(title or "")
    if not session_id:
        print(f"[dispatch] no session for {login} ({title})", file=sys.stderr)
        return
    message_id = "msg_" + hashlib.sha1(key.encode()).hexdigest()[:32]
    footer = (
        "\n\n---\n工具提示：开始前先 `git fetch origin && git rebase origin/main`；在你自己的克隆里跑 `npm run check`；"
        "开 PR 用 `sh /home/satori/Projects/GitHub/logistics-tms/scripts/open-pr.sh \"<ASCII title>\" <body-file>`"
        "（脚本按当前克隆的分支和 git 身份工作）。不要合并，不要推 main。"
    )
    payload = {"id": message_id, "text": text + footer, "delivery": "queue", "resume": True}
    opencode("post", f"/api/session/{session_id}/prompt", "--data", json.dumps(payload))


def label_names(item: dict) -> set[str]:
    return {label["name"] for label in item.get("labels") or []}


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text())
        except json.JSONDecodeError:
            return {}
    return {}


def save_state(state: dict) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True))
    tmp.replace(STATE_FILE)


def main() -> int:
    if in_peak_window():
        return 0

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with LOCK_FILE.open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0

        state = load_state()
        pr_seen = state.setdefault("prs", {})
        issue_seen = state.setdefault("issues", {})
        ids = session_ids()

        pulls = forgejo("/pulls?state=open&limit=100") or []
        for pull in pulls:
            number = pull["number"]
            updated = pull["updated_at"]
            key = f"pr:{number}"
            if pr_seen.get(key) == updated:
                continue
            pr_seen[key] = updated
            author = (pull.get("user") or {}).get("login", "")
            url = pull["html_url"]
            notify(
                ids,
                ARCHITECT,
                f"{key}:{updated}:review",
                f"PR #{number}《{pull['title']}》有更新，作者 {author}。\n{url}\n"
                "如果这条消息送达时该 PR 已经合并或关闭，直接忽略，不要重复审阅。\n"
                "请审阅：先跑 `npm run check` 与边界检查，按 R1-R4 给出结论；通过后用 squash 合并并删除分支。",
            )
            if author in SESSIONS and author != ARCHITECT:
                reviews = forgejo(f"/pulls/{number}/reviews") or []
                if reviews:
                    latest = sorted(reviews, key=lambda review: review.get("submitted_at") or "")[-1]
                    if latest.get("state") == "REQUEST_CHANGES":
                        notify(
                            ids,
                            author,
                            f"{key}:{updated}:changes",
                            f"你的 PR #{number} 被要求修改，请查看审阅意见并在同一分支修复：\n{url}",
                        )

        issues = forgejo("/issues?state=open&type=issues&limit=200") or []
        for issue in issues:
            number = issue["number"]
            updated = issue["updated_at"]
            key = f"issue:{number}"
            if issue_seen.get(key) == updated:
                continue
            issue_seen[key] = updated
            assignees = [user["login"] for user in issue.get("assignees") or []]
            labels = label_names(issue)
            url = issue["html_url"]
            for login in assignees:
                if login in SESSIONS:
                    notify(
                        ids,
                        login,
                        f"{key}:{updated}:{login}",
                        f"issue #{number}《{issue['title']}》有更新，已指派给你：\n{url}\n"
                        "请先确认这是你要做的工作；如果最新评论是你自己发出的且没有新指令，直接结束，不要重复评论。"
                        "需要契约变更时开 `type/contract` issue，不要改 contracts/。",
                    )
            if not assignees and "status/triage" in labels:
                notify(
                    ids,
                    ARCHITECT,
                    f"{key}:{updated}:triage",
                    f"新 issue #{number}《{issue['title']}》待分诊：\n{url}\n"
                    "请补标签、里程碑、指派负责人，必要时拆成多个模块 issue。",
                )

        save_state(state)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
