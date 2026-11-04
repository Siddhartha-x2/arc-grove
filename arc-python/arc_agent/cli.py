"""Text client for a running ARC service.

  python -m arc_agent.cli "what are my grove tasks?"
  python -m arc_agent.cli confirm <id> | reject <id> | undo <receipt> | status | memory
  python -m arc_agent.cli connect-grove https://grove.example   (key read from stdin)
  python -m arc_agent.cli disconnect-grove
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

from .config import Settings


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    data_dir = Settings.from_env().data_dir
    if "--data-dir" in args:
        i = args.index("--data-dir")
        data_dir = Path(args[i + 1])
        del args[i : i + 2]
    try:
        control = json.loads((data_dir / "control.json").read_text("utf-8"))
    except (OSError, ValueError):
        print("ARC is not running. Start it with: python -m arc_agent", file=sys.stderr)
        return 1

    def call(method: str, path: str, body: dict | None = None) -> dict:
        req = urllib.request.Request(
            f"http://127.0.0.1:{control['port']}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            method=method,
            headers={"Authorization": f"Bearer {control['token']}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as res:
                return json.loads(res.read())
        except urllib.error.HTTPError as e:
            return json.loads(e.read() or b"{}")
        except OSError:  # stale control.json after a hard stop
            return {"error": "ARC is not running. Start it with: python -m arc_agent"}

    cmd = args[0] if args else ""
    if cmd in ("confirm", "reject"):
        out = call("POST", f"/v1/proposals/{args[1]}/{cmd}", {})
    elif cmd == "undo":
        out = call("POST", f"/v1/undo/{args[1]}", {})
    elif cmd == "status":
        out = call("GET", "/v1/status")
    elif cmd == "memory":
        out = call("GET", "/v1/memory")
    elif cmd == "connect-grove":
        out = call("POST", "/v1/connectors/grove", {"base_url": args[1], "token": sys.stdin.readline().strip()})
    elif cmd == "disconnect-grove":
        out = call("DELETE", "/v1/connectors/grove", {})
    else:
        out = call("POST", "/v1/message", {"text": " ".join(args)})
    print(out.get("reply") or out.get("error") or json.dumps(out, indent=2))
    if out.get("receipt_id"):
        print(f"Undo: python -m arc_agent.cli undo {out['receipt_id']}")
    if out.get("proposal"):
        print(f"Proposal {out['proposal']['id']}: python -m arc_agent.cli confirm {out['proposal']['id']}  (or reject)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
