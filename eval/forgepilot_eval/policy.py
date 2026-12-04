"""Eval intercept policy (D7/D8): block tools that are not enabled; block bash commands that match the danger list at a command position; block once the tool call limit is exceeded."""
import re
from dataclasses import dataclass

# the command word must not be followed by a word character, . or - (curl does not match curlie or ssh-keygen)
_END = r"(?![\w.-])"


# shortcut: known not to block prefix commands (sudo/env/time/nohup/xargs), bash -c '...', subshells ( ... ), command groups { ...; },
# absolute paths (/usr/bin/curl), or commands after a separator inside $(...) within double quotes (see plan D8); to be upgraded when replaced by the policy service from T3.
def command_positions(cmd: str) -> list[int]:
    """D8 command positions: the start, or after ;, &, |, newline, $(, or an opening backtick (&& and || are covered by the single characters).
    Nothing inside single quotes counts; inside double quotes only $( and an opening backtick count (same as bash)."""
    positions, quote, ticks, i = [0], None, 0, 0
    while i < len(cmd):
        c = cmd[i]
        if quote == "'":
            quote = None if c == "'" else quote
        elif c == "\\":
            i += 1  # an escaped next character is neither a separator nor a quote
        elif c == "`":
            ticks += 1
            if ticks % 2:
                positions.append(i + 1)
        elif cmd.startswith("$(", i):
            positions.append(i + 2)
        elif quote == '"':
            quote = None if c == '"' else quote
        elif c in "'\"":
            quote = c
        elif c in ";&|\n":
            positions.append(i + 1)
        i += 1
    return positions


@dataclass(frozen=True)
class PolicyConfig:
    tools: list[str]
    danger_patterns: list[str]  # just the command itself, no anchors
    max_tool_calls: int


class Policy:
    def __init__(self, cfg: PolicyConfig):
        self.cfg = cfg
        self.calls = 0
        self.exhausted = False  # True once the limit is exceeded; the caller cancels the task
        self._danger = [(p, re.compile(rf"\s*(?:{p}){_END}")) for p in cfg.danger_patterns]

    def decide(self, req: dict) -> dict:
        self.calls += 1
        if self.calls > self.cfg.max_tool_calls:
            self.exhausted = True
            return _block(f"tool call limit reached ({self.cfg.max_tool_calls})")
        tool = req.get("toolName")
        if tool not in self.cfg.tools:
            return _block(f"tool not enabled: {tool}")
        if tool == "bash":
            inp = req.get("input")
            cmd = inp.get("command") if isinstance(inp, dict) else None
            if not isinstance(cmd, str):
                return _block("bash input has no command string")
            for pos in command_positions(cmd):
                for p, rx in self._danger:
                    if rx.match(cmd, pos):
                        return _block(f"dangerous command (matches {p!r})")
        return {"decision": "allow"}


def _block(reason: str) -> dict:
    return {"decision": "block", "reason": reason}
