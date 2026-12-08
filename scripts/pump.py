#!/usr/bin/env python3
"""Nudge the architect when the pipeline goes idle with work ready to assign.

This does not create or assign work on its own: it only sends a single prompt
to the architect session when

- there are ready, unassigned issues,
- no pull request is open,
- no logistics agent session is currently running,
- the architect inbox is empty,
- and it has not nudged within the last 30 minutes.

Run by a short cron automation. It exits immediately during peak hours.
"""
from __future__ import annotations

import fcntl
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

FORGEJO = os.environ.get("FORGEJO_URL", "http://127.0.0.1:8420")
REPO = "logistics/logistics-tms"
ARCHITECT = "logistics-architect"
STATE_DIR = Path.home() / ".local" / "state" / "logistics-agents"
STATE_FILE = STATE_DIR / "pump.json"
LOCK_FILE = STATE_DIR / "pump.lock"
CREDENTIALS = Path.home() / ".config" / "logistics-agents" / "credentials.env"
PEAK_TZ = ZoneInfo("Asia/Shanghai")
COOLDOWN = timedelta(minutes=30)
DRY_RUN = "--dry-run" in sys.argv or os.environ.get("PUMP_DRY_RUN") == "1"

SESSIONS = {
    ARCHITECT: "logistics:architect",
    "logistics:mdm": "logistics:mdm",
    "logistics:orders": "logistics:orders",
    "logistics:inbound": "logistics:inbound",
    "logistics:outbound": "logistics:outbound",
    "logistics:transport": "logistics:transport",
    "logistics:tracking": "logistics:tracking",
    "logistics:billing": "logistics:billing",
    "logistics:ui-kit": "logistics:ui-kit",
    "logistics:i18n": "logistics:i18n",
    "logistics:ui-admin-core": "logistics:ui-admin-core",
    "logistics:ui-admin-ops": "logistics:ui-admin-ops",
    "logistics:ui-customer": "logistics:ui-customer",
}


def peak(now: datetime | None = None) -> bool:
    current = (now or datetime.now(PEAK_TZ)).astimezone(PEAK_TZ)
    if current.weekday() >= 5:
        return False
    return 9 <= current.hour < 12 or 14 <= current.hour < 18


def token() -> str:
    for line in CREDENTIALS.read_text().splitlines():
        if line.startswith(f"{ARCHITECT}_TOKEN="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("architect token not found")


def forgejo(path: str):
    request = urllib.request.Request(
        f"{FORGEJO}/api/v1/repos/{REPO}{path}",
        headers={"Authorization": f"token {token()}", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode())
    except Exception as error:
        print(f"[pump] forgejo {path}: {error}", file=sys.stderr)
        return None


def opencode(*args: str):
    try:
        result = subprocess.run(["opencode", "api", *args], capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            return None
        text = result.stdout.strip()
        return json.loads(text) if text else None
    except Exception:
        return None


def main() -> int:
    if peak():
        return 0

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with LOCK_FILE.open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0

        now = datetime.now(tz=PEAK_TZ)
        state = {}
        if STATE_FILE.exists():
            try:
                state = json.loads(STATE_FILE.read_text())
            except json.JSONDecodeError:
                state = {}
        last = state.get("last_nudge_at")
        if last:
            try:
                if now - datetime.fromisoformat(last) < COOLDOWN:
                    return 0
            except ValueError:
                pass

        pulls = forgejo("/pulls?state=open&limit=20") or []
        if pulls:
            return 0

        payload = opencode("get", "/api/session?limit=100")
        if not isinstance(payload, dict):
            return 0
        sessions = {item.get("title"): item for item in payload.get("data", [])}

        architect = sessions.get(SESSIONS[ARCHITECT])
        if not architect:
            return 0
        inbox = opencode("get", f"/api/session/{architect['id']}/inbox")
        if not isinstance(inbox, dict) or inbox.get("data"):
            return 0

        for title, session in sessions.items():
            if title not in SESSIONS.values() or title == SESSIONS[ARCHITECT]:
                continue
            times = session.get("time") or {}
            if (times.get("busy") or 0) > (times.get("idle") or 0):
                return 0

        issues = forgejo("/issues?state=open&type=issues&limit=100") or []
        ready = [
            issue
            for issue in issues
            if not (issue.get("assignees") or [])
            and {"status/ready", "status/triage"} & {label["name"] for label in issue.get("labels") or []}
        ]
        if not ready:
            return 0

        ready.sort(key=lambda issue: issue["number"])
        lines = [
            "流水线已空闲：没有开放的 PR，也没有正在运行的模块会话，但有可分配的 issue。",
            "",
            "候选：",
        ]
        for issue in ready[:10]:
            lines.append(f"- #{issue['number']}《{issue['title']}》 {issue['html_url']}")
        lines.append("")
        lines.append(
            "请决定下一批分派（或明确暂缓）。如果这些属于你自己要做的平台/契约工作，直接开始即可。"
        )
        text = "\n".join(lines)

        if DRY_RUN:
            print(f"[dry-run] would nudge architect ({architect['id']}):\n{text}")
        else:
            message_id = "msg_" + __import__("hashlib").sha1(
                f"pump:{now.strftime('%Y%m%d%H%M')}".encode()
            ).hexdigest()[:32]
            response = opencode(
                "post",
                f"/api/session/{architect['id']}/prompt",
                "--data",
                json.dumps({"id": message_id, "text": text, "delivery": "queue", "resume": True}),
            )
            if response is None:
                return 0

        state["last_nudge_at"] = now.isoformat()
        STATE_FILE.write_text(json.dumps(state, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
