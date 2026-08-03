#!/usr/bin/env python3
from __future__ import annotations

import argparse
import atexit
import json
import os
import threading
import time
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import subprocess
import sys
import socket
from typing import Optional
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = Path(os.getenv("TMPDIR", "/private/tmp")) / "clorox-procurement-portal-launch.json"
HEARTBEAT_INTERVAL = 2.0
STATE_TTL_SECONDS = 6.0


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format, *args):
        sys.stdout.write(f"{self.address_string()} - - [{self.log_date_time_string()}] {format % args}\n")


def ensure_state_dir() -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)


def read_state() -> Optional[dict]:
    try:
        return json.loads(STATE_FILE.read_text())
    except Exception:
        return None


def write_state(pid: int, url: str) -> None:
    ensure_state_dir()
    STATE_FILE.write_text(json.dumps({"pid": pid, "url": url, "timestamp": time.time()}))


def clear_state() -> None:
    try:
        if STATE_FILE.exists():
            STATE_FILE.unlink()
    except Exception:
        pass


def process_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def state_is_fresh(payload: dict) -> bool:
    try:
        return (time.time() - float(payload.get("timestamp", 0))) <= STATE_TTL_SECONDS
    except Exception:
        return False


def url_alive(url: str) -> bool:
    try:
        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or not parsed.port:
            return False
        with socket.create_connection((parsed.hostname, parsed.port), timeout=0.75):
            return True
    except Exception:
        return False


def open_browser(url: str) -> None:
    try:
        if sys.platform == "darwin":
            subprocess.Popen(["open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif sys.platform.startswith("win"):
            os.startfile(url)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def server_url(server: ThreadingHTTPServer) -> str:
    host, port = server.server_address[:2]
    return f"http://{host}:{port}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()

    existing = read_state()
    if existing and state_is_fresh(existing) and process_alive(int(existing.get("pid", 0))) and existing.get("url") and url_alive(str(existing.get("url"))):
        url = existing.get("url")
        if url:
            print(f"Clorox Procurement Portal is already running at {url}")
            if not args.no_open:
                open_browser(url)
            return 0
    if existing:
        clear_state()

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    url = server_url(server)
    pid = os.getpid()
    write_state(pid, url)
    heartbeat_stop = threading.Event()

    def heartbeat():
        while not heartbeat_stop.wait(HEARTBEAT_INTERVAL):
            write_state(pid, url)

    threading.Thread(target=heartbeat, daemon=True).start()
    atexit.register(clear_state)

    print(f"Clorox Procurement Portal running at {url}")
    if not args.no_open:
        open_browser(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        heartbeat_stop.set()
        server.server_close()
        clear_state()
        print("Clorox Procurement Portal stopped cleanly")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
