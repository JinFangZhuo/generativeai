#!/usr/bin/env python3
"""Where tokens go, and phases (step two, item 3). Read-only; outputs JSON to stdout.

  python3 -I scripts/offline-compaction/token_breakdown.py [<arm.jsonl or mercor directory> ...]   # default same as growth.py

Both type and phase are inferred from the bash command text, not from the type of the tool call itself.

classify(command) -- classifies by "the last program actually executed":
1. Splitting: no split inside quotes, inside $( ), or at backslash escapes (e.g. find -exec ... \\;); split at &&, ||, ;, &, newline and |.
   The body of a heredoc (<<EOF ... EOF) is not treated as commands; it is kept only for rule 4 to decide whether python writes a file.
2. A pipeline (a | b | c): the first segment is the source; later segments that are pure filters (head tail wc sort uniq grep cut awk sed tr cat tee less ...) are skipped,
   otherwise (e.g. | xargs grep, | python) that segment becomes the pipeline's program. If the source reads a file and the filters include grep, it counts as search
   (cat f | grep x is equivalent to grep x f); python -m pytest ... | grep FAIL is still run_test.
3. A sequence of commands (&&, ;, newline) takes the last meaningful pipeline. Skipped: cd pushd popd export source . set unset pwd
   as well as echo/printf (when not redirected to a file), rm mkdir touch sleep true false clear exit wait, and syntax words such as for/done/fi.
   The right side of || is treated as a fallback (usually not executed) and used only when the whole left side is skipped. When everything is skipped: cd/export kind -> inspect_env, otherwise -> run_other.
4. Program -> type (VAR=x, sudo, time, nohup, env, timeout N and xargs options before the command are stripped first; bash/sh -c '...' is classified recursively):
   - edit: sed -i, perl -i, find -exec with an edit inside (e.g. find ... -exec sed -i ... \\;), patch, cp, mv, git checkout/restore/stash/apply/am/reset/revert/cherry-pick,
     cat/echo/printf redirected to write a file (including cat > f <<EOF), tee (as a pipeline source); also edit when python's -c string or any heredoc body in this command
     contains open(..., 'w'/'a') or write_text( (the cat > /tmp/fix.py <<EOF ... EOF; python /tmp/fix.py kind).
   - run_test: pytest, py.test, tox, nosetests, python -m pytest/unittest/nose, runtests.py / run_tests / run-tests scripts,
     manage.py test, make test/check, cargo/go/npm/yarn test. Judged by script name, so things like runtests.py --help also count as run_test (known small error). A test_*.py written to a file and then run does not count (it is run_other, a temporary reproduction script).
   - read_file: cat head tail less more nl wc diff cmp awk stat file xxd od strings, sed (without -i), git diff/show.
   - search: grep egrep fgrep rg ag ack find ls tree locate fd, git log/blame/grep/ls-files.
   - inspect_env: pip conda apt apt-get which whereis type uname env printenv whoami df free ps nproc, git status/branch/rev-parse/remote/config,
     python -V/--version, python -m pip, single-line python -c containing __file__/__version__/sys.version.
   - run_other: everything else (python scripts, python -c, Rscript, node, gcc, make, etc.).
   An empty command (no tool call in this step) returns None.

phase(step_index, commands_so_far) -- the phase of step commands_so_far[step_index], seeing only up to the current step:
   current command is edit -> modify; no edit before this: run_test/run_other -> reproduce, otherwise -> localize;
   an edit before: run_test/run_other -> verify, read_file/search/inspect_env -> localize. Current command empty -> None.

breakdown(series, commands) -- series is the output of growth.step_series / mercor_series (a single trajectory), or a list of trajectories;
   commands is aligned with it step by step, each step a list of commands (multiple tool calls / multiple keystroke batches in one step). A step with several commands is joined with newlines into one compound command in order and then classified,
   i.e. the last one is taken per rule 3. Totals by type and by phase: steps, steps with tool_tokens, tool_tokens sum, share of all tool_tokens, p50/p95.

Data: open-athena commands are taken from the command in assistant.tool_calls[*].function.arguments; multi-attempt rows are dropped (growth.load_oa).
mercor's assistant messages contain only Analysis/Plan, no keystrokes; commands are taken from lines with a shell prompt after "New Terminal Output:" in tool messages
(plus continuation lines right after them starting with "> ", i.e. heredocs/multi-line quotes); the terminal is 160 columns wide, so when a prompt line or continuation line is exactly 160 characters,
the next line is an automatic wrap and is joined directly onto it (possibly several lines in a row). "Current Terminal Screen" redraws the whole screen and repeats old commands, so it is not used;
keystrokes typed while a command is still running carry no prompt and cannot be captured either. Steps with no captured command are recorded as unclassified and counted separately.
"""
import functools
import glob
import json
import re
import shlex
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import growth  # noqa: E402

TYPES = ("read_file", "search", "run_test", "edit", "run_other", "inspect_env")
PHASES = ("reproduce", "localize", "modify", "verify")
HEREDOC = re.compile(r"(?<!<)<<(?!<)-?\s*(['\"]?)([A-Za-z_][\w.-]*)\1")
REDIR = re.compile(r"^(\d*|&)>")
QUOTED = re.compile(r"'[^']*'|\"(?:\\.|[^\"\\])*\"")
WRITE_TO = re.compile(r"(?<![<\w])\d*>>?\s*([^\s&|;<>]+)")
WRITES = re.compile(r"""open\([^)]*,\s*['"][wa]b?\+?['"]|write_text\(""")
SKIP_ENV = {"cd", "pushd", "popd", "export", "source", ".", "set", "unset", "pwd"}
SKIP = SKIP_ENV | {"echo", "printf", "rm", "mkdir", "touch", "sleep", "true", "false", "clear", "exit", "wait", ":"}
SYNTAX_END = {"done", "fi", "esac", "}", ")", "for", "case", "function"}
SYNTAX_PREFIX = {"do", "then", "else", "elif", "if", "while", "until", "!", "{", "("}
FILTERS = {"head", "tail", "wc", "sort", "uniq", "grep", "egrep", "fgrep", "cut", "awk", "sed", "tr", "less", "more",
           "cat", "tee", "column", "nl", "fold", "rev", "jq"}
GREPS = {"grep", "egrep", "fgrep", "rg"}
READ = {"cat", "head", "tail", "less", "more", "nl", "wc", "diff", "cmp", "awk", "stat", "file", "xxd", "od", "strings"}
SEARCH = {"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "ls", "tree", "locate", "fd"}
ENV = {"pip", "pip3", "conda", "apt", "apt-get", "apt-cache", "dpkg", "which", "whereis", "type", "uname", "env", "printenv", "whoami",
       "df", "free", "ps", "nproc"}
TEST_RUNNERS = {"pytest", "py.test", "tox", "nosetests"}
TEST_SCRIPT = re.compile(r"(^|/)(runtests\.py|run_tests[\w.]*|run-tests[\w.]*)$")
GIT = {**dict.fromkeys(("checkout", "restore", "stash", "apply", "am", "reset", "revert", "cherry-pick"), "edit"),
       **dict.fromkeys(("diff", "show"), "read_file"),
       **dict.fromkeys(("log", "blame", "grep", "ls-files"), "search"),
       **dict.fromkeys(("status", "branch", "rev-parse", "remote", "config"), "inspect_env")}
ARG_OPTS = {"timeout": {"-s", "-k", "--signal", "--kill-after"}, "xargs": {"-I", "-n", "-P", "-d", "-L", "-s", "-E", "-a"}}


def _split(cmd):
    """-> ([(op, segment text)], [heredoc bodies]); op is the connector before this segment (None/&&/||/;/|)."""
    segs, bodies, buf, op = [], [], [], None
    q, depth, pending, i, n = None, 0, [], 0, len(cmd)

    def flush(nop):
        nonlocal buf, op
        if nop == ";" and not "".join(buf).strip():
            return  # an empty segment (e.g. || followed by a newline continuation) is not split; keep the preceding connector
        segs.append((op, "".join(buf)))
        buf, op = [], nop

    while i < n:
        c = cmd[i]
        if q:
            buf.append(c)
            if c == "\\" and q == '"' and i + 1 < n:
                buf.append(cmd[i + 1]); i += 1
            elif c == q:
                q = None
            i += 1
            continue
        if c == "\\" and i + 1 < n:
            buf.append(cmd[i:i + 2]); i += 2
            continue
        if c in "'\"":
            q = c
        elif cmd.startswith("$(", i):
            depth += 1; buf.append("$("); i += 2
            continue
        elif c == ")" and depth:
            depth -= 1
        elif depth:
            pass
        elif (m := HEREDOC.match(cmd, i)):
            pending.append(m.group(2)); buf.append(m.group(0)); i = m.end()
            continue
        elif c == "\n":
            flush(";"); i += 1
            for tag in pending:  # the body starts on the next line and runs until the end marker on a line by itself
                lines = []
                while i < n:
                    e = cmd.find("\n", i)
                    e = n if e < 0 else e
                    line, i = cmd[i:e], e + 1
                    if line.strip() == tag:
                        break
                    lines.append(line)
                bodies.append("\n".join(lines))
            pending = []
            continue
        elif cmd.startswith(("&&", "||"), i):
            flush(cmd[i:i + 2]); i += 2
            continue
        elif c == ";":
            flush(";"); i += 1
            continue
        elif c == "|":
            flush("|"); i += 2 if cmd.startswith("|&", i) else 1
            continue
        elif c == "&" and not (buf and buf[-1] in "<>") and not cmd.startswith("&>", i):
            flush(";"); i += 1
            continue
        buf.append(c); i += 1
    flush(None)
    return segs, bodies


def _words(text):
    """-> (words with redirection tokens removed, whether it redirects to write a file (/dev/null and 2>&1 don't count; > inside quotes doesn't count))."""
    try:
        ws = shlex.split(text, comments=True)
    except ValueError:
        ws = text.split()
    writes = any(t != "/dev/null" for t in WRITE_TO.findall(QUOTED.sub("''", text)))
    return [w for w in ws if not REDIR.match(w) and not w.startswith("<")], writes


def _strip(ws):
    """Strip wrappers such as VAR=x, syntax words, sudo/time/env/timeout/xargs."""
    while ws:
        w = ws[0]
        if re.match(r"^[A-Za-z_]\w*=", w) or w in SYNTAX_PREFIX or w in ("sudo", "time", "nohup", "nice", "stdbuf"):
            ws = ws[1:]
        elif w in ("env", "timeout", "xargs"):
            ws, takes = ws[1:], ARG_OPTS.get(w, set())
            while ws and (ws[0].startswith("-") or re.match(r"^[A-Za-z_]\w*=", ws[0])):
                ws = ws[2:] if ws[0] in takes else ws[1:]
            if w == "timeout" and ws:
                ws = ws[1:]  # duration
        else:
            break
    return ws


def _python(args, bodies):
    code = args[args.index("-c") + 1] if "-c" in args[:-1] else None
    if "-m" in args[:-1]:
        mod = args[args.index("-m") + 1]
        if mod in ("pytest", "unittest", "nose") or mod == "django" and "test" in args:
            return "run_test"
        return "inspect_env" if mod == "pip" else "run_other"
    if "-V" in args or "--version" in args:
        return "inspect_env"
    script = next((a for a in args if not a.startswith("-")), None) if code is None else None
    if script and (TEST_SCRIPT.search(script) or (script.endswith("manage.py") and "test" in args)):
        return "run_test"
    if any(WRITES.search(b) for b in bodies + ([code] if code else [])):
        return "edit"
    if code and "\n" not in code.strip() and re.search(r"__file__|__version__|sys\.version", code):
        return "inspect_env"
    return "run_other"


def _program(text, bodies, source=True):
    """One pipeline segment -> type; returns ("skip", fallback type) when skipped; returns ("filter", whether grep) when acting as a filter."""
    ws, writes = _words(text)
    raw = [w for w in ws if not re.match(r"^[A-Za-z_]\w*=", w)]
    if not source and raw and raw[0] in FILTERS:
        return ("filter", raw[0] in GREPS)
    ws = _strip(ws)
    if not ws or ws[0] in SYNTAX_END:
        return None
    prog, args = ws[0].rsplit("/", 1)[-1], ws[1:]
    if prog in ("bash", "sh") and "-c" in args[:-1]:
        return classify(args[args.index("-c") + 1])
    if prog in ("echo", "printf", "cat") and writes or prog == "tee" and source:
        return "edit"
    if prog in SKIP:
        return ("skip", "inspect_env" if prog in SKIP_ENV else "run_other")
    if re.match(r"^python[\d.]*$", prog):
        return _python(args, bodies)
    if prog == "find" and "-exec" in args:
        inner = args[args.index("-exec") + 1:]
        if _program(shlex.join(inner[:inner.index(";")] if ";" in inner else inner), bodies) == "edit":
            return "edit"
    if prog in TEST_RUNNERS or TEST_SCRIPT.search(ws[0]):
        return "run_test"
    if prog in ("bash", "sh") and args and TEST_SCRIPT.search(args[0]):
        return "run_test"
    if prog in ("make", "cargo", "go", "npm", "yarn", "pnpm"):
        if set(args) & {"test", "tests", "check"}:
            return "run_test"
        return "inspect_env" if prog in ("npm", "yarn", "pnpm") and args[:1] in (["install"], ["i"], ["ci"], ["list"]) else "run_other"
    if prog == "git":
        sub = next((a for a in args if not a.startswith("-")), "")
        return GIT.get(sub, "run_other")
    if prog == "sed":
        return "edit" if any(a.startswith("--in-place") or re.match(r"^-[a-zA-Z]*i", a) for a in args) else "read_file"
    if prog == "perl":
        return "edit" if any(re.match(r"^-[a-zA-Z]*i", a) for a in args) else "run_other"
    if prog in ("patch", "cp", "mv"):
        return "edit"
    for kind, names in (("read_file", READ), ("search", SEARCH), ("inspect_env", ENV)):
        if prog in names:
            return kind
    return "run_other"


@functools.lru_cache(maxsize=None)
def classify(command: str) -> str:
    segs, bodies = _split(command or "")
    pipes = []  # [after ||, [segments]]
    for op, text in segs:
        if op == "|" and pipes:
            pipes[-1][1].append(text)
        else:
            pipes.append([op == "||", [text]])
    best, fallback, last_skip = None, None, None
    for after_or, stages in pipes:
        kind, grep = None, False
        for k, text in enumerate(stages):
            r = _program(text, bodies, source=k == 0)
            if isinstance(r, tuple):
                if r[0] == "filter":
                    grep |= r[1]
                elif kind is None:
                    last_skip = r[1]
            elif r:
                kind = r
        if kind == "read_file" and grep:
            kind = "search"
        if kind and after_or:
            fallback = kind
        elif kind:
            best = kind
    return best or fallback or last_skip


def phase(step_index: int, commands_so_far: list) -> str:
    cur = classify(commands_so_far[step_index])
    if cur is None:
        return None
    if cur == "edit":
        return "modify"
    edited = any(classify(c) == "edit" for c in commands_so_far[:step_index])
    if cur in ("run_test", "run_other"):
        return "verify" if edited else "reproduce"
    return "localize"


def breakdown(series, commands) -> dict:
    pairs = list(zip(series, commands)) if series and isinstance(series[0], list) else [(series, commands)]
    rows = []
    for s, cs in pairs:
        merged = ["\n".join(c) for c in cs]
        if len(merged) != len(s):
            raise ValueError(f"commands {len(merged)} != steps {len(s)}")
        rows += [(classify(merged[i]), phase(i, merged), x["tool_tokens"]) for i, x in enumerate(s)]
    total = sum(r[2] for r in rows if r[2] is not None)

    def group(idx, keys):
        out = {}
        for key in keys:
            xs = [r[2] for r in rows if r[idx] == key and r[2] is not None]
            out[key] = {"steps": sum(r[idx] == key for r in rows), "token_steps": len(xs), "tool_tokens": sum(xs),
                        "share": round(sum(xs) / total, 4) if total else None,
                        "p50": growth._q(xs, .5) if xs else None, "p95": growth._q(xs, .95) if xs else None}
        return out

    return {"steps": len(rows), "unclassified_steps": sum(r[0] is None for r in rows), "tool_tokens_total": total,
            "unclassified_tool_tokens": sum(r[2] for r in rows if r[0] is None and r[2] is not None),
            "by_type": group(0, TYPES), "by_phase": group(1, PHASES)}


def oa_commands(msgs) -> list:
    """Aligned step by step with step_series: one item per assistant, containing the command of its tool_calls (calls whose JSON fails to parse are skipped)."""
    out = []
    for m in msgs:
        if m.get("role") != "assistant":
            continue
        cs = []
        for tc in m.get("tool_calls") or []:
            try:
                c = json.loads(tc["function"]["arguments"]).get("command")
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
            if isinstance(c, str):
                cs.append(c)
        out.append(cs)
    return out


WRAP = 160  # Terminus's tmux width: when a prompt command line or continuation line is exactly this long, the next line is an automatic wrap
PROMPT = re.compile(r"^(?:\([^)\n]*\) )?[\w.-]+@[\w.-]+:[^\n#$]*[#$] (.+)$")


def mercor_commands(traj) -> list:
    """Aligned step by step with mercor_series: one item per assistant, containing the commands echoed in the tool message after it (see the module docstring)."""
    tm = traj["trajectory"].get("trajectory_messages") or []
    ai = [i for i, m in enumerate(tm) if m.get("role") == "assistant"]
    out = []
    for k, i in enumerate(ai):
        cs = []
        for m in tm[i + 1:ai[k + 1] if k + 1 < len(ai) else len(tm)]:
            s = m.get("content") or ""
            if m.get("role") != "tool" or s.startswith(growth.PARSE_ERROR) or "New Terminal Output:" not in s:
                continue
            cur, wrapped = None, False
            for line in s.split("New Terminal Output:", 1)[1].split("\n"):
                p = PROMPT.match(line)
                if cur is not None and wrapped:
                    cur[-1] += line  # previous line is exactly 160 characters: terminal auto-wrap, join this line onto it
                elif p:
                    cur = [p.group(1)]
                    cs.append(cur)
                elif cur is not None and (line == ">" or line.startswith("> ")):
                    cur.append(line[2:])
                else:
                    cur = None
                wrapped = cur is not None and len(line) == WRAP
        out.append(["\n".join(c) for c in cs])
    return out


def main():
    res = {}
    for src in [Path(a) for a in sys.argv[1:]] or growth.DEFAULTS:
        if src.is_dir():
            files = sorted(glob.glob(str(src / "tasks/*/traj_*.json")))
            pairs = [(growth.mercor_series(t), mercor_commands(t)) for t in (json.load(open(f)) for f in files)]
            r = breakdown([p[0] for p in pairs], [p[1] for p in pairs])
            del r["by_phase"]  # Terminal-Bench is not a "reproduce-localize-modify-verify" bug-fixing flow; phases are not reported
            res[src.name] = {"files": len(files), **r}
        else:
            pairs, skipped = growth.load_oa(src, lambda m: (growth.step_series(m), oa_commands(m)))
            res[src.stem] = {"skipped_multi_attempt": skipped, **breakdown([p[0] for p in pairs], [p[1] for p in pairs])}
    json.dump(res, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
