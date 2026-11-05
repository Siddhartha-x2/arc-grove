"""Run the ARC service:  python -m arc_agent [--data-dir DIR] [--port N]"""

from __future__ import annotations

import argparse
import logging
import signal
import sys
import threading

from .config import Settings, stranded_data
from .instance import AlreadyRunning
from .service import ArcService


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="arc-agent", description="Run the standalone ARC service.")
    parser.add_argument("--data-dir")
    parser.add_argument("--port", type=int)
    args = parser.parse_args(argv)
    settings = Settings.from_env(data_dir=args.data_dir, port=args.port)
    old = stranded_data(settings.data_dir)
    if old:
        print(f"ARC did not start: its data is still in the old folder {old}. Copy it to {settings.data_dir} first "
              "(docs/ARC_P7_CUTOVER.md, section 2), or start with --data-dir.", file=sys.stderr, flush=True)
        raise SystemExit(4)
    settings.data_dir.mkdir(parents=True, exist_ok=True)  # so the very first run logs to arc.log too
    logging.basicConfig(filename=str(settings.data_dir / "arc.log"), level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    service = ArcService(settings)
    try:
        service.start()
    except (AlreadyRunning, OSError) as e:
        service.memory.close()
        reason = str(e) if isinstance(e, AlreadyRunning) else f"Port {settings.port} is already in use ({e.strerror or e})."
        logging.warning("ARC did not start: %s", reason)
        print(f"ARC did not start: {reason}", file=sys.stderr, flush=True)
        raise SystemExit(3) from None
    print(f"ARC is running on 127.0.0.1:{settings.port} (profile {service.profile.profile_id}). Ctrl+C to stop.", flush=True)
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    while not stop.wait(0.5) and not service.shutdown_requested.is_set():
        pass
    service.stop()
    print("ARC stopped.")


if __name__ == "__main__":
    main()
