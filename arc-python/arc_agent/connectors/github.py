"""Read-only GitHub connector (ported from arc/connectors/github.mjs): recent
commits and open pull requests for the repositories the owner lists. Uses the
owner's own fine-grained token if given (kept DPAPI-protected); public
repositories work without one. Only GET requests. Commit text is data only."""

from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

from . import Capability, ConnectorError
from .http import Transport, default_transport
from ..secrets import SecretStore

REPO = re.compile(r"^[\w.-]{1,100}/[\w.-]{1,100}$")
TOKEN = re.compile(r"^(github_pat_|ghp_)\w{20,255}$")


class GithubConnector:
    name = "github"
    capabilities = (Capability("github.recent_activity", "listed repositories, read-only", "read"),)

    def __init__(self, data_dir: Path, secrets: SecretStore, transport: Transport = default_transport, now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "github.json"
        self.secrets, self._http, self.now = secrets, transport, now

    def repos(self) -> list[str]:
        try:
            data = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return []
        return [r for r in data if isinstance(r, str) and REPO.match(r)] if isinstance(data, list) else []

    def status(self) -> dict[str, Any]:
        r = self.repos()
        if not r:
            return {"state": "not-connected", "message": "No GitHub repositories added to ARC yet."}
        return {"state": "connected", "repositories": len(r), "token": bool(self.secrets.get("github"))}

    def _api(self, route: str, token: str | None) -> Any:
        headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ARC-local-agent"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            status, _, body = self._http("GET", "https://api.github.com" + route, headers, None, 10)
        except ConnectorError:
            raise ConnectorError("unavailable", "GitHub is unavailable right now.") from None
        if status == 401:
            raise ConnectorError("unauthorized", "GitHub rejected ARC's token. Replace it with: python -m arc_agent.cli github-token")
        if status in (403, 429):
            raise ConnectorError("rate-limited", "GitHub refused or rate-limited the request. Try again later.")
        if status == 404:
            raise ConnectorError("not-found", "Repository not found (or the token can't see it).")
        if status != 200:
            raise ConnectorError("unavailable", "GitHub is unavailable right now.")
        try:
            return json.loads(body)
        except ValueError:
            raise ConnectorError("invalid", "GitHub returned an unexpected response.") from None

    def activity(self, repo: str, days: int = 7) -> dict[str, Any]:
        if not REPO.match(repo):
            raise ConnectorError("invalid", "Use owner/name.")
        token = self.secrets.get("github")
        since = datetime.fromtimestamp(self.now() - days * 86400, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        commits = self._api(f"/repos/{repo}/commits?since={quote(since)}&per_page=20", token)
        pulls = self._api(f"/repos/{repo}/pulls?state=open&per_page=10", token)
        if not isinstance(commits, list) or not isinstance(pulls, list):
            raise ConnectorError("invalid", "GitHub returned an unexpected response.")
        return {
            "repo": repo,
            "days": days,
            "commits": [
                {
                    "sha": str(c.get("sha", ""))[:7],
                    "message": str((c.get("commit") or {}).get("message", "")).split("\n")[0][:120],
                    "date": str(((c.get("commit") or {}).get("author") or {}).get("date", ""))[:10],
                }
                for c in commits
                if isinstance(c, dict)
            ],
            "pulls": [{"number": p.get("number"), "title": str(p.get("title", ""))[:120]} for p in pulls if isinstance(p, dict)],
        }

    def _save(self, items: list[str]) -> list[str]:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, indent=2), "utf-8")
        tmp.replace(self.file)
        return items

    def add(self, repo: str) -> list[str]:
        if not REPO.match(str(repo)):
            raise ValueError("Use owner/name, for example Siddhartha-x2/arc-grove.")
        return self._save(list(dict.fromkeys([*self.repos(), repo])))

    def remove(self, repo: str) -> list[str]:
        return self._save([r for r in self.repos() if r != repo])

    def set_token(self, token: str) -> None:
        if not TOKEN.match(str(token or "")):
            raise ValueError("That does not look like a GitHub token.")
        self.secrets.set("github", token)

    def remove_token(self) -> None:
        self.secrets.remove("github")
