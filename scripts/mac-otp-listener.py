#!/usr/bin/env python3
"""
Lightweight macOS background listener for mail2telegram OTP push via ntfy.

Subscribes to `<OTP_NTFY_URL>/json`, copies incoming verification codes to the
macOS clipboard (`pbcopy`), and displays a native macOS notification.

Configuration (in order of precedence):
  1. Environment variables: `OTP_NTFY_URL`, optional `OTP_NTFY_TOKEN`
  2. Config file: `~/.config/mail2telegram-otp/config.json` (or `--config <path>`)
"""

import argparse
import collections
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from typing import Deque, Dict, Optional, Set, Tuple

DEFAULT_CONFIG_PATH = os.path.expanduser("~/.config/mail2telegram-otp/config.json")
SOCKET_TIMEOUT_SECONDS = 90  # ntfy sends keepalives roughly every 30-45s
MAX_SEEN_IDS = 200


def log(msg: str) -> None:
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def load_config(config_path: str) -> Tuple[str, Optional[str]]:
    url = os.environ.get("OTP_NTFY_URL", "").strip()
    token = os.environ.get("OTP_NTFY_TOKEN", "").strip() or None

    if not url and os.path.exists(config_path):
        with open(config_path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        url = str(data.get("url", "")).strip()
        token = str(data.get("token", "")).strip() or token

    if not url:
        raise RuntimeError(
            f"OTP_NTFY_URL is not set and no `url` found in {config_path}"
        )
    return url.rstrip("/"), token


def copy_to_clipboard(text: str) -> None:
    subprocess.run(["/usr/bin/pbcopy"], input=text.encode("utf-8"), check=True)


def show_notification(code: str, subtitle: str, body: str) -> None:
    # Pass strings via argv so quotes/backslashes in email subjects never break AppleScript.
    script = (
        "on run argv\n"
        "  set titleText to item 1 of argv\n"
        "  set subtitleText to item 2 of argv\n"
        "  set bodyText to item 3 of argv\n"
        '  display notification bodyText with title titleText subtitle subtitleText sound name "Glass"\n'
        "end run\n"
    )
    subprocess.run(
        [
            "/usr/bin/osascript",
            "-e",
            script,
            f"验证码已复制: {code}",
            subtitle[:80],
            body[:160],
        ],
        check=False,
    )


def parse_otp_message(raw_message: str) -> Optional[Tuple[str, str, str]]:
    text = raw_message.strip()
    if not text:
        return None
    try:
        obj = json.loads(text)
        if isinstance(obj, dict) and obj.get("code"):
            code = str(obj["code"]).strip()
            sender = str(obj.get("senderName") or obj.get("sender") or "Mail2Telegram").strip()
            subject = str(obj.get("subject") or "邮箱验证码").strip()
            return code, sender, subject
    except json.JSONDecodeError:
        pass
    # Plain-text fallback (useful for manual curl tests like `curl -d "123456" <url>`).
    if len(text) <= 16 and any(ch.isdigit() for ch in text):
        return text, "Mail2Telegram", "测试验证码"
    return None


def subscribe_loop(base_url: str, token: Optional[str]) -> None:
    seen_order: Deque[str] = collections.deque()
    seen_set: Set[str] = set()
    backoff = 1
    first_connect = True

    while True:
        stream_url = f"{base_url}/json"
        if not first_connect:
            stream_url += "?since=15s"

        headers: Dict[str, str] = {"User-Agent": "mail2telegram-mac-otp/1.0"}
        if token:
            headers["Authorization"] = f"Bearer {token}"

        req = urllib.request.Request(stream_url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=SOCKET_TIMEOUT_SECONDS) as resp:
                log("Connected to ntfy OTP stream.")
                backoff = 1
                first_connect = False
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if event.get("event") != "message":
                        continue
                    event_id = str(event.get("id") or "")
                    if event_id and event_id in seen_set:
                        continue
                    if event_id:
                        seen_set.add(event_id)
                        seen_order.append(event_id)
                        if len(seen_order) > MAX_SEEN_IDS:
                            seen_set.discard(seen_order.popleft())

                    parsed = parse_otp_message(str(event.get("message") or ""))
                    if not parsed:
                        continue
                    code, sender, subject = parsed
                    try:
                        copy_to_clipboard(code)
                        show_notification(code, sender, subject)
                        log(f"Copied OTP from {sender} (len={len(code)}).")
                    except Exception as exc:  # noqa: BLE001
                        log(f"Failed to handle OTP: {exc}")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            log(f"Stream disconnected ({exc}); reconnecting in {backoff}s...")
        except Exception as exc:  # noqa: BLE001
            log(f"Unexpected stream error ({exc}); reconnecting in {backoff}s...")

        time.sleep(backoff)
        backoff = min(backoff * 2, 15)


def main() -> int:
    parser = argparse.ArgumentParser(description="Listen for mail2telegram OTP via ntfy on macOS.")
    parser.add_argument("--config", default=DEFAULT_CONFIG_PATH, help="Path to JSON config file.")
    args = parser.parse_args()

    def handle_sigterm(_signum: int, _frame: object) -> None:
        log("Stopping listener.")
        sys.exit(0)

    signal.signal(signal.SIGTERM, handle_sigterm)
    signal.signal(signal.SIGINT, handle_sigterm)

    try:
        base_url, token = load_config(args.config)
    except Exception as exc:  # noqa: BLE001
        log(f"Config error: {exc}")
        return 1

    subscribe_loop(base_url, token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
