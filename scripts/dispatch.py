#!/usr/bin/env python3
"""Wake OpenCode sessions when Forgejo has new work for them.

Design notes (why this is not a stream of queued prompts):

1. Events are collected into a per-session pending box instead of being pushed
   into a busy session immediately.
2. A session only receives a prompt when its inbox is empty (nothing already
   waiting) and all pending items are revalidated against Forgejo first.
3. Items that were merged or closed while pending are dropped; merged PRs are
   turned into a single "pull main" note for the author.
4. Multiple updates for the same PR/issue collapse into one entry, and one run
   sends at most one consolidated message per session.

It exits immediately during DeepSeek peak-pricing hours.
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
DRY_RUN = "--dry-run" in sys.argv or os.environ.get("DISPATCH_DRY_RUN") == "1"

SESSIONS = {
    ARCHITECT: "logistics:architect",
    "logistics-agent-platform": "logistics:platform",
    "logistics-agent-ux": "logistics:ux",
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

FOOTER = (
    "\n\n---\n工具提示：开始前先 `git fetch origin && git rebase origin/main`；"
    "所有 Node 命令必须在 flake 环境中运行：`nix develop -c npm run check`。"
    "不要使用系统 node/npm，不要往系统或 nix profile 安装软件。不要合并、不要推 main。"
)


def in_peak_window(now: datetime | None = None) -> bool:
    current = (now or datetime.now(PEAK_TZ)).astimezone(PEAK_TZ)
    if current.weekday() >= 5:
        return False
    return 9 <= current.hour < 12 or 14 <= current.hour < 18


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
        if error.code != 404:
            print(f"[dispatch] forgejo {path} -> {error.code}", file=sys.stderr)
        return None
    except Exception as error:
        print(f"[dispatch] forgejo {path} failed: {error}", file=sys.stderr)
        return None


def opencode(*args: str) -> object | None:
    try:
        result = subprocess.run(["opencode", "api", *args], capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            print(f"[dispatch] opencode {args[0]} failed: {result.stderr[:300]}", file=sys.stderr)
            return None
        text = result.stdout.strip()
        return json.loads(text) if text else None
    except Exception as error:
        print(f"[dispatch] opencode error: {error}", file=sys.stderr)
        return None


def session_map() -> dict[str, str]:
    payload = opencode("get", "/api/session?limit=200")
    if not isinstance(payload, dict):
        return {}
    found: dict[str, str] = {}
    for session in payload.get("data", []):
        title = session.get("title")
        if title in SESSIONS.values() and title not in found:
            found[title] = session["id"]
    return found


def inbox_empty(session_id: str) -> bool:
    payload = opencode("get", f"/api/session/{session_id}/inbox")
    if not isinstance(payload, dict):
        return False
    items = payload.get("data")
    return isinstance(items, list) and len(items) == 0


def label_names(item: dict) -> set[str]:
    return {label["name"] for label in item.get("labels") or []}


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text())
        except json.JSONDecodeError:
            pass
    return {}


def save_state(state: dict) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True))
    tmp.replace(STATE_FILE)


def compose(login: str, items: list[dict]) -> str:
    if login == ARCHITECT:
        header = "你有以下待处理更新（发送前已复核，已合并/关闭的条目已过滤）："
    else:
        header = "你有以下待处理更新（发送前已复核）："

    lines = [header, ""]
    for index, item in enumerate(items, start=1):
        if item["kind"] == "merged":
            lines.append(
                f"{index}. [已合并] PR #{item['number']}《{item['title']}》已 squash 合并。"
                f"请 `git fetch origin && git rebase origin/main` 后继续。"
            )
            continue
        if item["kind"] == "pr":
            action = (
                "请审阅：先跑 `npm run check` 与边界检查，按 R1-R4 给出结论；"
                "通过后用 squash 合并并删除分支。"
                if login == ARCHITECT
                else "审阅意见已更新，请在同一分支处理并 push。"
            )
            lines.append(
                f"{index}. PR #{item['number']}《{item['title']}》作者 {item.get('author', '?')}。\n"
                f"   {item['url']}\n   {action}"
            )
            continue
        lines.append(
            f"{index}. issue #{item['number']}《{item['title']}》有更新。\n"
            f"   {item['url']}\n"
            "   如果最新评论是你自己发的且没有新指令，直接结束，不要重复评论。"
        )

    lines.append(
        "\n这些是合并后的快照，不是实时流。若某条已经处理过（例如已合并），"
        "直接说明并忽略；一次性处理完这一批即可。"
    )
    return "\n".join(lines) + FOOTER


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
        # migrate the old flat "seen" format
        seen = state.get("seen")
        if not isinstance(seen, dict):
            seen = {}
            for key, value in (state.get("prs") or {}).items():
                seen[key] = value
            for key, value in (state.get("issues") or {}).items():
                seen[key] = value
        pending: dict[str, dict[str, dict]] = state.get("pending") or {}
        previous_open: dict[str, dict] = state.get("open_prs") or {}

        pulls = forgejo("/pulls?state=open&limit=100") or []
        issues = forgejo("/issues?state=open&type=issues&limit=200") or []
        sessions = session_map()

        def enqueue(login: str, key: str, item: dict) -> None:
            if login not in SESSIONS:
                return
            pending.setdefault(login, {})[key] = item

        current_open: dict[str, dict] = {}
        for pull in pulls:
            number = str(pull["number"])
            updated = pull["updated_at"]
            author = (pull.get("user") or {}).get("login", "")
            current_open[number] = {"author": author, "title": pull["title"], "updated": updated}
            key = f"pr:{number}"
            if seen.get(key) == updated:
                continue
            seen[key] = updated
            enqueue(
                ARCHITECT,
                key,
                {
                    "kind": "pr",
                    "number": pull["number"],
                    "title": pull["title"],
                    "url": pull["html_url"],
                    "author": author,
                },
            )
            if author in SESSIONS and author != ARCHITECT:
                reviews = forgejo(f"/pulls/{pull['number']}/reviews") or []
                if reviews:
                    latest = sorted(reviews, key=lambda review: review.get("submitted_at") or "")[-1]
                    if latest.get("state") == "REQUEST_CHANGES":
                        enqueue(
                            author,
                            f"{key}:changes",
                            {
                                "kind": "pr",
                                "number": pull["number"],
                                "title": pull["title"],
                                "url": pull["html_url"],
                                "author": author,
                            },
                        )

        for issue in issues:
            number = issue["number"]
            updated = issue["updated_at"]
            key = f"issue:{number}"
            if seen.get(key) == updated:
                continue
            seen[key] = updated
            assignees = [user["login"] for user in issue.get("assignees") or []]
            labels = label_names(issue)
            item = {
                "kind": "issue",
                "number": number,
                "title": issue["title"],
                "url": issue["html_url"],
            }
            for login in assignees:
                enqueue(login, key, item)
            if not assignees and "status/triage" in labels:
                enqueue(ARCHITECT, key, item)

        # PRs that disappeared from the open list become one merged note for the author.
        for number, info in previous_open.items():
            if number in current_open:
                continue
            pull = forgejo(f"/pulls/{number}")
            if not isinstance(pull, dict):
                continue
            if pull.get("merged"):
                author = (pull.get("user") or {}).get("login", "")
                if author in SESSIONS and author != ARCHITECT:
                    enqueue(
                        author,
                        f"merged:pr:{number}",
                        {
                            "kind": "merged",
                            "number": pull["number"],
                            "title": pull["title"],
                            "url": pull["html_url"],
                        },
                    )

        # Revalidate, then send at most one consolidated message per session.
        for login in list(pending.keys()):
            items = pending.get(login) or {}
            if not items:
                pending.pop(login, None)
                continue

            valid: dict[str, dict] = {}
            for key, item in items.items():
                if item["kind"] == "merged":
                    valid[key] = item
                    continue
                if item["kind"] == "pr":
                    pull = forgejo(f"/pulls/{item['number']}")
                    if not isinstance(pull, dict) or pull.get("state") != "open" or pull.get("merged"):
                        continue
                    if pull.get("updated_at"):
                        item["updated_at"] = pull["updated_at"]
                    item["title"] = pull.get("title", item["title"])
                    valid[key] = item
                else:
                    issue = forgejo(f"/issues/{item['number']}")
                    if not isinstance(issue, dict) or issue.get("state") != "open":
                        continue
                    item["title"] = issue.get("title", item["title"])
                    valid[key] = item

            pending[login] = valid
            if not valid:
                continue

            title = SESSIONS.get(login)
            session_id = sessions.get(title or "")
            if not session_id:
                print(f"[dispatch] no session for {login} ({title})", file=sys.stderr)
                continue
            if not inbox_empty(session_id):
                # something is already waiting; keep the consolidated batch for later
                continue

            signature = "|".join(sorted(f"{key}@{item.get('updated_at', '')}" for key, item in valid.items()))
            message_id = "msg_" + hashlib.sha1(signature.encode()).hexdigest()[:32]
            ordered = sorted(valid.values(), key=lambda item: (item["kind"] != "merged", item["number"]))
            text = compose(login, ordered)
            if DRY_RUN:
                print(f"[dry-run] would send to {login} ({session_id}), {len(ordered)} item(s):\n{text}\n")
                pending[login] = {}
                continue
            payload = {"id": message_id, "text": text, "delivery": "queue", "resume": True}
            if opencode("post", f"/api/session/{session_id}/prompt", "--data", json.dumps(payload)) is not None:
                pending[login] = {}

        state = {
            "seen": seen,
            "pending": {login: items for login, items in pending.items() if items},
            "open_prs": current_open,
        }
        save_state(state)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
