"""Text client for a running ARC service.

  python -m arc_agent.cli "what are my grove tasks?"
  python -m arc_agent.cli confirm <id> | reject <id> | undo <receipt> | status | memory
  python -m arc_agent.cli connect-grove https://grove.example   (key read from stdin)
  python -m arc_agent.cli disconnect-grove
  python -m arc_agent.cli model-server lmstudio | ollama <port> <model> [embedding model]   (any OpenAI-compatible server on this PC)
  python -m arc_agent.cli model-autostart on|off   (ARC loads Qwen in LM Studio after sign-in; off by default)
  python -m arc_agent.cli doctor [--json]   (read-only cutover readiness check; works with ARC stopped)
  python -m arc_agent.cli shutdown   (stop the running ARC service cleanly)
  python -m arc_agent.cli reminders | quiet-hours 22:30 07:00 | cancel-reminder <id>
  python -m arc_agent.cli routines | screen-reading on|off
  python -m arc_agent.cli window   (open the ARC window, if a window design is installed)
  python -m arc_agent.cli apps | app-add <name> <path.exe> | app-remove <name>
  python -m arc_agent.cli folders | files-allow <folder> | files-deny <folder>
  python -m arc_agent.cli github-repos | github-add owner/name | github-remove owner/name
  python -m arc_agent.cli github-token   (token read from stdin) | github-token-remove
  python -m arc_agent.cli weather | weather-set "<city>" | weather-off   (Open-Meteo, for the briefing)
  python -m arc_agent.cli news | news-add <https feed url> | news-remove <url>   (RSS/Atom headlines, at most 6 feeds)
  python -m arc_agent.cli web-search on|off   (on by default; searches only when you ask in so many words)
  python -m arc_agent.cli email | email-connect you@gmail.com [imap server] (app password from stdin) | email-off   (read-only)
  python -m arc_agent.cli telegram | telegram-token (stdin) | telegram-pair | telegram-off | telegram-share-private on|off
  python -m arc_agent.cli mcp | mcp-add <name> <full path to .exe> [args...] | mcp-remove <name>
  python -m arc_agent.cli mcp-trust|mcp-untrust <server> <tool>   (trusted tools run without asking; others always ask)
  python -m arc_agent.cli calendar-connect | calendar-disconnect   (sign-in only if the owner enabled it)
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

from .config import Settings


LIST_COMMANDS = {
    "apps": ("GET", "/v1/apps", None),
    "app-remove": ("DELETE", "/v1/apps", "name"),
    "folders": ("GET", "/v1/folders", None),
    "files-allow": ("POST", "/v1/folders", "path"),
    "files-deny": ("DELETE", "/v1/folders", "path"),
    "github-repos": ("GET", "/v1/github/repos", None),
    "github-add": ("POST", "/v1/github/repos", "repo"),
    "github-remove": ("DELETE", "/v1/github/repos", "repo"),
    "github-token-remove": ("DELETE", "/v1/github/token", None),
    "weather": ("GET", "/v1/weather", None),
    "weather-set": ("POST", "/v1/weather", "city"),
    "weather-off": ("DELETE", "/v1/weather", None),
    "news": ("GET", "/v1/news", None),
    "news-add": ("POST", "/v1/news", "url"),
    "news-remove": ("DELETE", "/v1/news", "url"),
}


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    data_dir = Settings.from_env().data_dir
    if "--data-dir" in args:
        i = args.index("--data-dir")
        data_dir = Path(args[i + 1])
        del args[i : i + 2]
    if args[:1] == ["model-autostart"]:  # ARC's own setting; works whether or not ARC is running
        from .assistant.app import AssistantConfig
        from .model_warmup import default_lms, valid_lms

        path = data_dir / "assistant.json"
        cfg = AssistantConfig.load(path)
        if len(args) > 1 and args[1].lower() in ("on", "off"):
            cfg.start_model = args[1].lower() == "on"
            cfg.save(path)
        lms = cfg.lms_path or default_lms()
        print(f"Model warm-up after sign-in is {'ON' if cfg.start_model else 'off'}. "
              + (f"lms.exe: {'found' if valid_lms(lms) else 'NOT found'} ({lms}). " if cfg.start_model else "")
              + "It takes effect the next time the ARC tray starts.")
        return 0
    if args[:1] == ["model-server"]:  # ARC's own setting; takes effect when ARC restarts
        from .llm import model_config, save_model_config

        try:
            if len(args) >= 2 and args[1] == "lmstudio":
                save_model_config(data_dir, "lmstudio")
            elif len(args) >= 4 and args[1] in ("openai", "ollama", "llamacpp"):
                save_model_config(data_dir, "openai", int(args[2]) if args[2].isdigit() else 0, args[3], args[4] if len(args) > 4 else "")
            elif len(args) > 1:
                print("Use: model-server lmstudio | model-server ollama <port> <model> [embedding model]")
                return 2
        except ValueError as e:
            print(e)
            return 2
        c = model_config(data_dir)
        print("Model server: LM Studio (Qwen) on 127.0.0.1." if c["kind"] == "lmstudio" else
              f"Model server: OpenAI-compatible on 127.0.0.1:{c['port']}, model {c['model']}" + (f", embeddings {c['embedding_model']}" if c["embedding_model"] else ", no embeddings (word matching)") + ".")
        print("Restart ARC for a change to take effect.")
        return 0
    if args[:1] == ["doctor"]:
        from . import doctor

        return doctor.main(Settings.from_env(data_dir=data_dir), as_json="--json" in args)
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
    elif cmd == "window":
        # Same as the tray's "Open ARC window": a one-time code, never the control token, goes to the browser.
        from .service import window_available

        out = call("POST", "/v1/ui/code", {}) if window_available() else {"reply": "There's no ARC window yet. It's being redesigned."}
        if out.get("code"):
            import os
            import subprocess

            from .assistant.app import browser_for_app_window

            url = f"{out['url']}#code={out['code']}"
            browser = browser_for_app_window()
            if browser:
                subprocess.Popen([browser, f"--app={url}", "--start-maximized"], shell=False, close_fds=True)
                from .assistant.window_icon import brand_soon

                brand_soon(8.0, background=False)  # ARC's icon on the taskbar, not the browser's placeholder
            else:
                os.startfile(url)  # type: ignore[attr-defined]
            out = {"reply": "Opened the ARC window."}
    elif cmd == "shutdown":
        out = call("POST", "/v1/shutdown", {})
        out = {"reply": "ARC is stopping."} if not out.get("error") else out
    elif cmd == "reminders":
        d = call("GET", "/v1/proactive")
        if "error" in d:
            out = d
        else:
            q = d.get("quiet", [0, 0])
            lines = [f"{r['id'][:8]}  {r['at']}  {r['text']}" for r in d.get("reminders", [])] or ["No reminders."]
            lines += [f"{w['id'][:8]}  watcher: {w['kind']}" for w in d.get("watchers", [])] or ["No watchers."]
            lines.append(f"Quiet hours: {q[0] // 60:02d}:{q[0] % 60:02d}-{q[1] // 60:02d}:{q[1] % 60:02d}")
            out = {"reply": "\n".join(lines)}
    elif cmd == "quiet-hours":
        out = call("POST", "/v1/proactive/quiet", {"start": args[1], "end": args[2]}) if len(args) == 3 else {"error": "Use: quiet-hours HH:MM HH:MM"}
        out = {"reply": f"Quiet hours set to {args[1]}-{args[2]}."} if "quiet" in out else out
    elif cmd == "cancel-reminder":
        d = call("GET", "/v1/proactive")
        ids = [x["id"] for x in d.get("reminders", []) + d.get("watchers", []) if len(args) > 1 and x["id"].startswith(args[1])]
        out = call("POST", f"/v1/proactive/cancel/{ids[0]}", {}) if len(ids) == 1 else {"error": "Give the id (or its first characters) from `reminders`."}
        out = {"reply": "Cancelled." if out.get("cancelled") else "Nothing was cancelled."} if "cancelled" in out else out
    elif cmd == "routines":
        out = call("POST", "/v1/message", {"text": "list my routines"})
    elif cmd == "screen-reading":
        on = len(args) > 1 and args[1].lower() in ("on", "yes", "true", "1")
        out = call("POST", "/v1/settings", {"screen_reading": on})
        out = {"reply": ("Screen reading is ON: ARC looks at your screen only when you ask, and never keeps the image." if on
                         else "Screen reading is off.")} if "screen_reading" in out else out
    elif cmd == "status":
        out = call("GET", "/v1/status")
    elif cmd == "memory":
        out = call("GET", "/v1/memory")
    elif cmd == "connect-grove":
        out = call("POST", "/v1/connectors/grove", {"base_url": args[1], "token": sys.stdin.readline().strip()})
    elif cmd == "disconnect-grove":
        out = call("DELETE", "/v1/connectors/grove", {})
    elif cmd in LIST_COMMANDS:
        method, path, key = LIST_COMMANDS[cmd]
        out = call(method, path, {key: args[1]} if key else ({} if method != "GET" else None))
        if isinstance(out, list):
            out = {"reply": "\n".join(x if isinstance(x, str) else f"{x['name']}: {x['path']}" for x in out) or "(none)"}
    elif cmd == "web-search" and len(args) >= 2:
        out = call("POST", "/v1/web", {"on": args[1].lower() in ("on", "yes", "1", "true")})
    elif cmd == "email":
        out = call("GET", "/v1/email")
    elif cmd == "email-connect" and len(args) >= 2:
        print("Paste the app password, then press Enter (it isn't shown or saved unless it works):", file=sys.stderr)
        out = call("POST", "/v1/email", {"user": args[1], "host": args[2] if len(args) > 2 else "", "password": sys.stdin.readline().strip()})
    elif cmd == "email-off":
        out = call("DELETE", "/v1/email", {})
    elif cmd == "telegram":
        out = call("GET", "/v1/telegram")
    elif cmd == "telegram-token":
        out = call("POST", "/v1/telegram/token", {"token": sys.stdin.readline().strip()})
    elif cmd == "telegram-pair":
        out = call("POST", "/v1/telegram/pair", {})
        if out.get("code"):
            out = {"reply": f"Send this to your bot from your phone within 10 minutes:  /pair {out['code']}"}
    elif cmd == "telegram-off":
        out = call("DELETE", "/v1/telegram", {})
    elif cmd == "telegram-share-private" and len(args) >= 2:
        out = call("POST", "/v1/telegram/share", {"on": args[1].lower() in ("on", "yes", "1", "true")})
    elif cmd == "mcp":
        out = call("GET", "/v1/mcp")
    elif cmd == "mcp-add" and len(args) >= 3:
        out = call("POST", "/v1/mcp", {"name": args[1], "path": args[2], "args": args[3:], "wait": True})
    elif cmd == "mcp-remove" and len(args) >= 2:
        out = call("DELETE", "/v1/mcp", {"name": args[1], "wait": True})
    elif cmd in ("mcp-trust", "mcp-untrust") and len(args) >= 3:
        out = call("POST", "/v1/mcp/trust", {"server": args[1], "tool": args[2], "on": cmd == "mcp-trust", "wait": True})
    elif cmd == "github-token":
        out = call("POST", "/v1/github/token", {"token": sys.stdin.readline().strip()})
    elif cmd == "calendar-connect":
        out = call("POST", "/v1/connectors/google-calendar/connect", {})
        if out.get("authorization_url"):
            out = {"reply": "Open this address in your browser to allow read-only Calendar access:\n" + out["authorization_url"]}
    elif cmd == "calendar-disconnect":
        out = call("DELETE", "/v1/connectors/google-calendar", {})
    elif cmd == "app-add":
        out = call("POST", "/v1/apps", {"name": args[1], "path": args[2]})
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
