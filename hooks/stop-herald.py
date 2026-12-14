#!/usr/bin/env python3
"""Stop hook (parley PG5: H1, R2): a turn may end only after Claude labelled it with
`parley.sh herald --kind need|done|info|quiet "<sentence>"`. The label is found in the
transcript, or (the transcript is written late) by the marker file `.herald-last` being
newer than the turn's start. The parley herald policy decides what rings; this hook only
checks that the decision was made. Fails open: any error lets the turn end.
"""
import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CALL = re.compile(r"^(\S*/)?(parley\.sh\s+herald\s+--kind\s+\w+|herald)(\s|$)")
REASON = ('Label this turn before it ends: run ~/development/parley/parley.sh herald --kind '
          'need|done|info|quiet "<one sentence: project, what is done or what you need>" as your '
          'last action. need = the user is needed, done = work finished, info = progress, '
          'quiet = nothing for the user (never rings). Your parley herald policy decides what is sent.')


def labelled(cmd: str) -> bool:
    return any(CALL.match(seg.strip()) for seg in re.split(r"&&|\|\||[;&|\n(]", cmd))


def main():
    inp = json.load(sys.stdin)
    if inp.get("stop_hook_active"):  # already reminded once in this turn: never loop
        return
    try:
        if json.loads((ROOT / "settings.json").read_text()).get("herald_policy") == "off":
            return  # herald is off: no reminder (S2)
    except (OSError, ValueError):
        pass
    entries = []
    with open(inp["transcript_path"]) as f:
        for line in f:
            try:
                entries.append(json.loads(line))
            except ValueError:
                pass
    start = None  # the turn starts with the last real user entry (tool results are "user" entries too)
    for i in range(len(entries) - 1, -1, -1):
        e = entries[i]
        if e.get("type") != "user" or e.get("isMeta"):
            continue
        c = (e.get("message") or {}).get("content")
        if isinstance(c, list) and c and all(isinstance(x, dict) and x.get("type") == "tool_result" for x in c):
            continue
        start = i
        break
    if start is None:
        return
    for e in entries[start + 1:]:
        if e.get("type") != "assistant":
            continue
        for x in (e.get("message") or {}).get("content") or []:
            if isinstance(x, dict) and x.get("type") == "tool_use" and x.get("name") == "Bash" and labelled(str((x.get("input") or {}).get("command", ""))):
                return
    try:  # the herald call may not be flushed yet: the wrapper's marker counts
        t0 = datetime.fromisoformat(entries[start]["timestamp"].replace("Z", "+00:00")).timestamp()
        if float((ROOT / ".herald-last").read_text().split()[0]) >= t0:
            return
    except (OSError, ValueError, KeyError, IndexError):
        pass
    print(json.dumps({"decision": "block", "reason": REASON}))


if __name__ == "__main__":
    try:
        main()
    except Exception:  # fail open
        pass
    sys.exit(0)
