#!/usr/bin/env bash
# parley: discussion tool (see README.md).
#   parley.sh serve              start the server if it is not running
#   parley.sh open <topic>       serve + open the topic in the "discuss" Firefox window,
#                                 unless a tab of that topic is already open
#   parley.sh wait <topic> <n> [hours]  block until answers/round-<n>.json exists (default
#                                 at most 12 h, exit 2), then print it compactly
#   parley.sh status <topic>     round, open questions, latest answers (to resume)
#   parley.sh resolve <topic> <id> "<decision>" [spec]   mark a question resolved
#   parley.sh reply <topic> <id> <round> "<html>"         append a reply box to a question
#   parley.sh round <topic>      start the next round (prints its number)
#   parley.sh check <topic>      resolved questions without a spec reference
#   parley.sh wait general [hours]     (General tab) returns new notes, marks them taken
#   parley.sh answer general <note-id> "<html>"   answer under a note
#   parley.sh ask <t> <id> <disc|-> "<title>" A="label|desc" B*="…"   add an open question  [--follows <id>]
#   parley.sh set <t> intro|next|title "<text>"    parley.sh stopped   (Work: stop asked?)
#   parley.sh uml <topic> <id>   render blocks/<id>.puml to SVG (PlantUML)
#   parley.sh doing <topic> "<text>"   what Claude is doing now (shown while it works)
#   parley.sh phase <id> state|current|steps|step|check|report …   progress in the Work tab
#   parley.sh job <topic> start|done|fail <id> "<text>"   background job shown in the tab
#   parley.sh noteanswer <topic> <round> "<html>"   answer the note sent with a round
#   parley.sh remark-answer <t> <round> <n[,m,…]> "<html>"   one answer for remarks n, m (shown under the first)
#   (ANSWER NOW lines: answer with remark-fold <t> <key> "<answer>"; the box shows it as Claude's answer)
#   parley.sh remark-fold <t> <round-n|now…> "<what changed>"   a remark is folded into its section; wrap the rewritten passage in <span class="folded" data-fold="key">
#   parley.sh thread-answer <t> <round-n|now…> "<html>"   my entry in a remark thread (micro chat)
#   parley.sh close <topic> [--force]   archive a finished topic (hidden, kept)
#   parley.sh reopen <topic>      bring an archived topic back
#   parley.sh backup             tar the discussions (projects/) into backups/
#   parley.sh stop               stop the server
#   parley.sh settings [herald on|off | herald-policy off|need|done|all | notes N]
#   parley.sh herald --kind need|done|info|quiet "<sentence>"   label a turn; the policy decides what rings
#   parley.sh follows <t> <id> <other>|-   the question depends on <other>: built-in option "Resolve according to …"
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT="${PARLEY_PROJECT:-cyrodracs}"
PORT="${PARLEY_PORT:-${DISCUSS_PORT:-8765}}"
URL="http://127.0.0.1:$PORT"

running() { curl -s -o /dev/null "$URL/" 2>/dev/null; }

serve() {
  running && return 0
  nohup python3 "$DIR/parley.py" >"$DIR/server.log" 2>&1 &
  for _ in $(seq 1 50); do running && return 0; sleep 0.1; done
  echo "parley: server did not start, see $DIR/server.log" >&2; exit 1
}

ensure_profile() {
  grep -q "^Name=discuss$" "$HOME/.mozilla/firefox/profiles.ini" 2>/dev/null \
    || firefox -CreateProfile discuss >/dev/null 2>&1
}

# Braces: bash reads the whole block before running it, so editing this file
# never breaks a wait that is already running.
{
case "${1:-}" in
  serve) serve ;;
  open)
    t="${2:?topic}"; [ -d "$DIR/projects/$PROJECT/$t" ] || { echo "no topic $t" >&2; exit 1; }
    serve; ensure_profile
    age=$(curl -s "$URL/api/seen/$t" | python3 -c 'import json,sys;a=json.load(sys.stdin)["age"];print(-1 if a is None else int(a))')
    if [ "$age" -ge 0 ] && [ "$age" -le 6 ]; then
      echo "tab already open (polled ${age}s ago), it reloads by itself"
    else
      (firefox -P discuss --new-tab "$URL/t/$t/" >/dev/null 2>&1 &)
      echo "opened $URL/t/$t/"
    fi ;;
  wait)
    t="${2:?topic}"; d="$DIR/projects/$PROJECT/$t"
    if [ "$t" = general ]; then   # General tab: no rounds; returns new notes
      [ -d "$d" ] || { echo "no topic $t" >&2; exit 1; }
      # K2: one session listens to General and passes notes on
      if [ -f "$d/.listener" ] && o=$(head -c 20 "$d/.listener") && [ "$o" != "$$" ] && [[ "$o" =~ ^[0-9]+$ ]] && tr '\0' ' ' 2>/dev/null < "/proc/$o/cmdline" | grep -q "parley.sh wait general"; then
        echo "parley: another session already listens to General (pid $o)" >&2; exit 3
      fi
      end=$(( $(date +%s) + ${3:-12} * 3600 ))
      echo "$$" > "$d/.listener"
      trap '[ "$(head -c 20 "$d/.listener" 2>/dev/null)" = "$$" ] && rm -f "$d/.listener"' EXIT; trap 'exit 143' TERM INT HUP
      until python3 "$DIR/parley.py" newnotes general; do
        [ "$(date +%s)" -lt "$end" ] || { echo "parley: no notes in time" >&2; exit 2; }
        sleep 2
      done
      trap - EXIT; echo "got $(date +%s)" > "$d/.listener"; exit 0
    fi
    n="${3:?round}"
    [ -d "$d" ] || { echo "no topic $t" >&2; exit 1; }
    f="$d/answers/round-$n.json"
    end=$(( $(date +%s) + ${4:-12} * 3600 ))
    echo "$$" > "$d/.listener"   # the page shows "Claude is listening"; .doing stays (K1: only `round` clears it)
    trap '[ "$(head -c 20 "$d/.listener" 2>/dev/null)" = "$$" ] && rm -f "$d/.listener"' EXIT; trap 'exit 143' TERM INT HUP
    while [ ! -f "$f" ]; do
      [ "$(date +%s)" -lt "$end" ] || { echo "parley: no answers for $t round $n in time" >&2; exit 2; }
      # PG10: "Fold in now" wakes Claude without the round being sent
      if python3 "$DIR/parley.py" newfolds "$t"; then trap - EXIT; echo "got $(date +%s)" > "$d/.listener"; echo "answering your remark" > "$d/.doing"; exit 0; fi
      sleep 2
    done
    trap - EXIT; echo "got $(date +%s)" > "$d/.listener"; echo "reading your answers" > "$d/.doing"
    python3 "$DIR/parley.py" compact "$t" "$f" --take; echo "(full: $f)" ;;
  status|compact|resolve|reply|round|check|doing|phase|answer|newnotes|uml|stopped|ask|set|close|reopen|job|noteanswer|settings|herald|follows|remark-answer|remark-fold|newfolds|thread-answer) python3 "$DIR/parley.py" "$@" ;;
  backup)  # discussions are not in git: tar them (keeps the last 20)
    mkdir -p "$DIR/backups"; f="$DIR/backups/projects-$(date +%Y%m%d-%H%M%S).tar.gz"
    tar -czf "$f" -C "$DIR" --exclude='.listener' projects && echo "$f"
    ls -1t "$DIR"/backups/projects-*.tar.gz | tail -n +21 | xargs -r rm -f ;;
  stop) pkill -f "$DIR/parley.py" && echo stopped || echo "not running" ;;
  *) sed -n '2,25p' "$0"; exit 1 ;;
esac
exit
}
