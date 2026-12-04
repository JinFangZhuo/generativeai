"""Drive one task through the stdio bridge: write protocol lines to stdin, read protocol lines from stdout (engine.md "Transport: stdio bridge").

Synchronous implementation: a reader thread puts stdout lines into a queue and the main loop takes them with a timeout, so it does not hang even if the bridge never outputs anything.
"""
import itertools
import json
import queue
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Callable

TERMINAL = {"run.settled", "run.failed", "run.cancelled"}
ID_FIELD = {"intercept_request": "callId", "confirm_request": "confirmId"}  # pairing field to echo back in the reply
DENY_CONFIRM = {"approved": False, "by": "eval", "reason": "eval does not confirm"}


@dataclass
class RunResult:
    terminal: dict | None
    failure: str | None
    timed_out: bool


def run_task(
    cmd: list[str],
    start: dict,
    decide: Callable[[dict], dict],
    on_event: Callable[[dict], None],
    timeout_s: float,
    kill: Callable[[], None],
    grace_s: float = 15,
    should_cancel: Callable[[], bool] | None = None,
) -> RunResult:
    """kill is provided by the caller (e.g. removes the container); it is called when shutdown exceeds grace_s, then the bridge subprocess is killed.
    When should_cancel returns True, the same cancel/shutdown path as a timeout is taken, but timed_out is False (e.g. tool call limit exceeded)."""
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8", errors="replace")
    lines: queue.Queue[str | None] = queue.Queue()

    def pump():
        with proc.stdout:  # close at EOF instead of leaving it to GC
            for line in proc.stdout:
                lines.put(line)
        lines.put(None)  # EOF

    threading.Thread(target=pump, daemon=True).start()
    ids = itertools.count(1)
    terminal = failure = None
    timed_out = False
    deadline = time.monotonic() + timeout_s
    kill_at = None  # force-kill time once shutdown has started

    def send(msg: dict):
        try:
            proc.stdin.write(json.dumps(msg) + "\n")
            proc.stdin.flush()
        except (OSError, ValueError):
            pass  # bridge exited or stdin closed: the failure is recorded via stdout EOF

    def shut_down(cancel: bool):
        nonlocal kill_at
        if kill_at is None:
            kill_at = time.monotonic() + grace_s
            if cancel:
                send({"type": "cancel", "requestId": f"py-{next(ids)}"})

    try:
        send(start)
        while True:
            now = time.monotonic()
            if kill_at is None and now >= deadline:
                timed_out = True
                shut_down(cancel=True)
            if kill_at is None and should_cancel and should_cancel():
                shut_down(cancel=True)
            if kill_at is not None and now >= kill_at:
                kill()
                proc.kill()
                break
            try:
                wait = (deadline if kill_at is None else kill_at) - now
                # with should_cancel, check at least once a second so we can cancel promptly even without output for a long time (e.g. a tool is running)
                line = lines.get(timeout=max(0, min(wait, 1) if should_cancel else wait))
            except queue.Empty:
                continue
            if line is None:
                # grace counts from the moment of EOF (now was taken before the blocking get)
                try:
                    proc.wait(timeout=max(0, grace_s if kill_at is None else kill_at - time.monotonic()))
                except subprocess.TimeoutExpired:
                    kill()
                    proc.kill()
                    proc.wait()
                if terminal is None and failure is None:
                    failure = f"bridge exited: code {proc.returncode}"
                break

            problem = None
            try:
                msg = json.loads(line)
            except ValueError:
                msg, problem = None, "non-JSON line"
            if problem is None and not (isinstance(msg, dict) and isinstance(msg.get("type"), str)):
                problem = "message without type"
            if problem is None and msg["type"] == "event":
                ev = msg.get("event")
                if not (isinstance(ev, dict) and isinstance(ev.get("type"), str) and isinstance(ev.get("seq"), int)):
                    problem = "event without type/seq"
            key = ID_FIELD.get(msg["type"]) if problem is None else None
            if key and not isinstance(msg.get(key), str):
                problem = f"{msg['type']} without {key}"
            if problem:
                failure = failure or f"protocol: {problem}: {line.rstrip()[:200]}"
                shut_down(cancel=True)
                continue

            if msg["type"] == "event":
                on_event(ev)
                if ev["type"] in TERMINAL and terminal is None:
                    terminal = ev
                    shut_down(cancel=False)
                    proc.stdin.close()  # the bridge closes the WebSocket and the runner shuts down
            elif msg["type"] == "intercept_request":
                send({"type": "intercept_decision", "requestId": f"py-{next(ids)}", "callId": msg["callId"], **decide(msg)})
            elif msg["type"] == "confirm_request":
                send({"type": "confirm_response", "requestId": f"py-{next(ids)}", "confirmId": msg["confirmId"], **DENY_CONFIRM})
            # accepted and error (e.g. stale_response) do not affect the result
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        try:
            proc.stdin.close()
        except OSError:
            pass
    return RunResult(terminal, failure, timed_out)
