#!/usr/bin/env python3
"""Create a Forgejo issue for the current clone's user.

Usage: python3 scripts/forgejo-issue.py "<title>" <body-file> [label1,label2]
"""
import json
import subprocess
import sys
import urllib.request

BASE = "http://127.0.0.1:8420/api/v1/repos/logistics/logistics-tms"
CREDENTIALS = "/home/satori/.config/logistics-agents/credentials.env"


def token_for(login: str) -> str:
    for line in open(CREDENTIALS):
        if line.startswith(f"{login}_TOKEN="):
            return line.split("=", 1)[1].strip()
    raise SystemExit(f"no token for {login}")


def call(method: str, path: str, token: str, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={"Authorization": f"token {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request) as response:
        return json.loads(response.read().decode() or "null")


def main() -> int:
    if len(sys.argv) < 3:
        raise SystemExit('usage: forgejo-issue.py "<title>" <body-file> [labels]')
    title = sys.argv[1]
    body = open(sys.argv[2]).read()
    wanted = [name.strip() for name in (sys.argv[3] if len(sys.argv) > 3 else "").split(",") if name.strip()]

    login = subprocess.check_output(["git", "config", "user.name"], text=True).strip()
    token = token_for(login)

    known = {label["name"]: label["id"] for label in call("GET", "/labels?limit=100", token)}
    labels = [known[name] for name in wanted if name in known]

    issue = call("POST", "/issues", token, {"title": title, "body": body, "labels": labels})
    print(f"#{issue['number']} {issue['html_url']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
