# parley: didactic discussions with Claude

Design questions are discussed on a local web page, not in the chat: with
pictures, mock-ups and configuration, one question per accordion, options
and a note per question, and a "Send" button that hands the answers to
Claude. Agreed with the user on 2026-12-14; this README is the tool's
specification and is updated in the same step as every change to the tool.

**Location** (user, 2026-12-14, rounds 27–30): its own app in
`~/development/parley/`, a cross-cutting tool for all projects (it started
as `cyrodracs/discuss/`). Git: public at github.com/nidwe72/parley (round 41). The
discussions of a project live in `projects/<project>/<topic>/` (not in
git: working material; decisions go into the project's specs).
`PARLEY_PROJECT` (default `cyrodracs`) selects the project; one project
per server and page for now, a switcher only when a second project exists.
Port 8765 (`PARLEY_PORT`); Firefox profile stays `discuss` (it holds the
unsent drafts). PlantUML: `tools/plantuml.jar` (not in git) or
`PARLEY_PLANTUML`. Backup of the discussions: `parley.sh backup`.

## Use

```
parley/parley.sh open <topic>      # start server; open the page in the "discuss" Firefox window
                                     # unless a page is already open (it then updates by itself)
parley/parley.sh wait <topic> <n> [hours]   # (Claude, in the background) returns when round n
                                     # is sent, printed compactly ("D1 = A (Do now) · note: …");
                                     # gives up after 12 h (exit 2)
parley/parley.sh status [topic]    # round, open questions, latest answers; without topic: all tabs (resume after a break)
parley/parley.sh resolve <topic> <id> "<decision>" [spec]
parley/parley.sh reply <topic> <id> <round> "<html>"   # append an answer box to a question
parley/parley.sh round <topic>     # start the next round
parley/parley.sh check <topic>     # resolved questions without a spec reference
parley/parley.sh doing <topic> "<text>"   # what Claude does now ("" clears)
parley/parley.sh ask <t> <id> <disc|-> "<title>" A="label|desc" B*="label"   # add an open question (* = recommended)
parley/parley.sh set <t> intro|next|title "<text>"   # without rewriting discussion.json by hand
parley/parley.sh stopped               # Work run: did the user ask to stop? (exit 0 = yes)
parley/parley.sh wait general [hours]     # General tab: returns new notes
parley/parley.sh answer general <id> "<html>"
parley/parley.sh thread-answer <t> <key> "<html>"   # micro chat: <round>-<n> / now… (remarks), note-<round>, gnote-<note id> (PG20)
parley/parley.sh rewrite <t> n-<round>|gn-<note id>|<chat key>:answer|<chat key>:<i> "<html>"   # rewrite a note answer or chat reply (PG22)
parley/parley.sh phase <id> state|current|steps|step|check|report|committed|pushed|level|show …
parley/parley.sh checkpoint <id> add <topic> <level> "<after ids comma>" "<why>" | state planned|running|green|red ["<result>"] | remove | show
parley/parley.sh job <t> start <id> "<title>" | done <id> ["<html>"] | fail <id> ["<why>"]   # background jobs
parley/parley.sh service start <name> "<text>" | stop <name> | list   # app servers Claude runs (jobs line, PG19)
parley/parley.sh noteanswer <t> <round> "<html>"   # answer the note sent with a round
parley/parley.sh close <t> [--force] | reopen <t>   # archive a finished topic / bring it back
parley/parley.sh uml <t> <id>      # render blocks/<id>.puml to SVG
parley/parley.sh backup            # tar projects/ into backups/
parley/parley.sh serve | stop
```

**Resuming in a new session:** `parley.sh status` (all tabs) or `parley.sh status <topic>`, then act on the
answers, then `wait` again. Do not re-read fragments you do not need.

- Server: `parley.py`, Python standard library, `127.0.0.1:8765` only
  (`PARLEY_PORT` to change; `DISCUSS_PORT` still works, legacy). Shared by all Claude sessions.
- Firefox: profile `discuss` (created on first use), one window the user
  places on the screen they want. A new browser tab is opened only if no
  page polled the server in the last 6 seconds.
- Security: every request must be addressed to `127.0.0.1:<port>` or
  `localhost:<port>` (Host check); a send (POST) is accepted only from the
  page itself (Origin check, JSON). Otherwise any web page in any browser
  could post "answers" that Claude would take for the user's words.
  Bootstrap and Font Awesome 4.7 (`static/vendor/font-awesome/`: css, fonts, `LICENSE.txt`;
  fonts SIL OFL 1.1, css MIT; copied from the Debian package fonts-font-awesome, only the
  font paths in the css changed, PG23) are served from `static/vendor/`; no internet needed.
- Endpoints: `/` and `/t/<topic>/` (the page; a closed or unknown topic
  redirects to `/`), `/static/…`, `/api/topics`, `/api/seen/<t>` (age of
  the last poll, for `open`), `/api/stamps` (`topics`: change stamps,
  `tool`: stamp of `static/`, `listening`, `doing`, `jobs`: running jobs
  per topic, `services`: registered app servers, PG19), `/t/<topic>/<file>`, `/t/<topic>/stamp`,
  `/t/<topic>/answers` (GET all rounds incl. Claude's note answer, POST one
  round), `/t/<topic>/notes` (GET/POST; used by General),
  `POST /t/work/stop`, `/t/<topic>/reopen` (POST, PG2) and `/t/<topic>/reopens` (GET). `archive` is never a topic.

## The page

- **One page, one tab per broad topic** (`projects/<project>/<topic>/`). A broad topic
  is usually what one Claude session works on: its own rounds, its own
  Send, its own wait. A red dot with the number of open questions marks
  the tabs where it is the user's turn; the browser tab title says
  "● Your turn (n) · Discussions" or "Waiting · Discussions".
- Inside a topic, **discussions** (sub-topics) group the questions and
  background blocks.
- Sections, top to bottom: **Where we stand** (overview blocks: decisions,
  resulting design, implementation plans), **Background** (reference
  blocks per discussion, collapsed), **This round** (open questions,
  expanded, options + "Note or question to Claude"), **general note +
  Send**, **Resolved** (collapsed, marked "✓ decision", explanation and all
  earlier answers kept).
- **Sidebar** (wide windows): every entry of the current tab, grouped by
  discussion; marks the entry in view while scrolling; buttons "Collapse
  all", "Open questions" and "Mark all read" (removes every "new" mark of the tab).
  The headings (Where we stand, This round, Notes, Background, Resolved;
  Phases in Work, Notes in General) are links to their section (G2). A
  click on an entry opens that section and scrolls to it (G7); opening
  counts as "seen" for the "new" mark.
- **Each tab remembers** its open sections and scroll position while the
  page is open (G3): switching away and back returns to the same place
  (a `#topic:anchor` link jumps to the anchor instead). Only on a tab's
  first visit does the first overview block open by itself (and then stays
  open until you close it, PG22b). Diagram images are keyed by the topic's
  stamp; a redrawn image keeps its old height until it is loaded (PG22b).
- **Every redraw keeps the place** (PG22b, G55 A); see "Keeping the place" below.
- **Floating Send and Note** (G9, G10): two buttons stacked in the right
  margin, on every topic tab and in Work until sent, and in General (G62 A). "➤ Send" (badge:
  answered / open questions; in Work "▶ Start" with the number selected)
  does exactly what the Send button at the bottom does, including "Send
  anyway"; its messages show above the buttons. "✎ Note" or the key **N**
  (when not typing) opens the general note as a panel where you are; it
  edits the same draft as the note box at the bottom (a dot on the button
  shows a draft), Esc closes it. In General (G62 A) "➤ Send" sends the
  General note (no badge) and "✎ Note" opens the same panel on the General
  note's draft, with a line naming what is ticked under "About" (ticked at
  the top); a message such as "tick About" shows above the buttons. The
  page keeps a strip on the right free (128 px, 76 px on narrow windows,
  where the buttons shrink), so the buttons never cover text.
- **Listening line** (under the status): "● Claude is listening" while a
  `parley.sh wait` runs for the topic (`projects/<project>/<t>/.listener` holds its
  pid), otherwise "○ No Claude session is listening. Your input is saved;
  tell a Claude session "continue parley <topic>"". (When answers arrive
  the working line below takes over.)
- **Decisions so far**: the last entry under Where we stand, built by the
  page from the resolved questions (decision and spec reference). Claude
  does not write a decision list by hand.
- **Marks** (PG3: G6, G8): **new** (red) = a section you have never
  opened; **changed** (blue) = its text differs from when you last opened
  it. Both show in the header and in the sidebar until you open the
  section; an entry that is **open** while its text changes (PG25: G60 A)
  keeps the blue "changed" mark, a soft blue background and its sidebar
  mark until you have looked at it: after your next scroll, key, click or
  touch it counts as seen once part of it has been in the middle of the
  window for about 3 s (or at once when you click in it); then the blue
  fades; "Mark all read" clears both for the tab. Opening counts, also
  through a sidebar click or a tab restoring its open sections (G3). The
  browser keeps per topic the fingerprint of the last open
  (`discuss:seen2:<t>`) and whether it was ever opened
  (`discuss:opened:<t>`); on the first load after PG3 everything shown
  before counted as opened (`discuss:marks3:<t>`), so the switch caused
  no flood. A question moved to Resolved with the user's own decision is
  not marked (round 19). **Decisions so far** has its own mark: "n new
  decisions", and the rows added since you last opened it are highlighted
  while it stays open (`discuss:decs:<t>`).
- **Close strip**: the grey strip on the left of every open section closes it.
- **Links**: `<a href="#anchor">` opens the enclosing sections and scrolls
  to the element (it flashes); `<a href="#topic:anchor">` switches tab first.
- **Send** works in every tab, also with nothing open ("Send note to
  Claude"); after sending, the answer area is locked until the next round.
- The page polls every 2 seconds, re-renders when a topic folder changes,
  reloads completely when `static/` changes.
- **Drafts** (unsent choices and notes) live in browser storage, one entry
  per topic (`discuss:draft:<topic>`), per question, independent of the
  round. Every keystroke merges just that field, so tab switches, new
  rounds and a second open page never wipe input. Send removes only what
  it sent. A redraw keeps focus, cursor and scroll position.
- The server refuses (409) a send for a round that is not the current one
  or was already sent, so a stale page never overwrites earlier answers.
- **Questions that depend on another** (PG8: G14): `parley.sh ask … --follows
  K6` (or `parley.sh follows <t> <id> K6|-` for an existing question) stores
  `follows` and adds a built-in last option "Resolve according to K6"
  (value `FK6`, dashed, tagged "built in"). While K6 is open, the dependent
  sits indented under it with ↳ (list and sidebar); its title shows
  "depends on K6" (a link to K6 that does not toggle the question). When
  the user picks the built-in option, Claude derives the answer once K6 is
  decided and resolves it as "follows K6: …". `status` prints "(depends on K6)".
- **"Just so you know"** (PG14: G28 A): a third mode in every remark box,
  next to "Answer me" and "Change the text" (no ⚡ button). For remarks that
  need no answer, e.g. "I approve this section". `wait` prints `remark 1 [just
  so you know: …]`; Claude acts on it, opens no chat, changes no text, and
  marks it with `parley.sh remark-noted <t> <round> <n[,m,…]>`: the remark
  then shows "✓ noted by Claude" (stored in `answers/remarks-<round>.json` as
  `{covers, noted: true}`). Its ⚡ button reads "Send now": `wait` prints `NOTE NOW
  <key> …`, and Claude marks it with `parley.sh remark-noted <t> <key>`.
- **A note on a whole section** (PG14: G26 A): "✎ note" in each section's
  title bar and "✎ note on this section" at its end open a remark without a
  quote (`quote: ""`), about the whole section. Its box sits at the end of
  the section, tagged "whole section"; otherwise it works like any remark
  (Answer now, Change the text, threads). `wait` prints `>>> (whole
  section)` in place of the quote. Not offered once the round is sent.
- **Remarks on selected sentences** (PG9: G15, G17): select at least 3
  characters in any block or question text (not in the answer form); a
  "💬 Remark" button appears above the selection. A remark stores the
  section (`scope`: question id or `b-<block>`), the quote and your text;
  the quote gets a yellow numbered mark, and the remark box sits under its
  paragraph (in a table: inside the cell). Drafts are kept like notes
  (`draft.rmk`), listed in the ✎ Note panel (click = jump), and sent with
  the round as `remarks`. `wait` prints `remark 1 · block fw-concepts >>>
  "quote" // text`. Claude answers with `parley.sh remark-answer <t> <round>
  1,3,4 "<html>"`: one answer may cover several remarks (Claude decides
  which belong together); it is shown under the first, the others show
  "answered together with remark 1 ↑". Stored in
  `answers/remarks-<round>.json` (not `round-*.json`: that pattern means
  round files). A quote that is no longer found is listed with "sentence
  changed". "Your notes in this tab" lists each round's remarks with
  their answers. Marks are matched without whitespace, so a selection
  across table cells or bold words is found again.
- **Folding remarks into the text** (PG10: G18): a draft remark has
  "Answer me" (default) or "Change the text" (`mode: fold`, printed as
  `remark 1 [fold into the text]`), and "⚡ Change the text now": that sends only
  this remark at once (`POST /t/<t>/fold` → `answers/fold-now<ms>.json`);
  every running `wait` of the tab checks `parley.sh newfolds <t>` and
  returns with "FOLD NOW <key> …" (the round stays open: wait again for
  the same round). A sent remark keeps "Change the text" (with the next
  Send: `answers/fold-<round>-<n>.json`, printed by the next `wait` as
  "fold in (asked later)"; Undo until Claude has it) and "or change it now",
  in its box and in "Your notes in this tab". Claude rewrites the section,
  wraps the rewritten passage in `<span class="folded" data-fold="<key>">`
  and runs `parley.sh remark-fold <t> <key> "<what changed>"` (stored in
  `answers/folds.json`). The page shows a dotted underline and ✎; hover
  shows the remark, the sentence before (its quote) and what changed. A
  marker retires with your next request in that tab (PG12, below;
  `discuss:foldseen:<t>`); "Show changes from remarks (✎)" under the side
  buttons shows all again. A folded remark has no yellow mark any more and
  is listed as "✎ Text changed". A fold that changed nothing (no `span.folded` for its key) shows as a box at the remarked sentence: your remark and Claude's "what"; it retires like a marker. `remark-fold` clears the tab's "working" line. Remarks sent with "Change the text now" belong to no round: "Your notes in this tab" lists them under "Text changed at once" (waiting, being folded, or done with what changed). Only `wait` takes fold requests
  (`compact --take`); `status` only shows them.
- **Words: "change the text"** (PG13: G23 A): the page never says "fold in"
  (it sounded like closing a chat); every label says "change the text"
  ("⚡ Change the text now", "Change the text from this chat", "✎ Changed
  from your remark", "Show changes from remarks (✎)"). Commands and files
  keep the name fold (`remark-fold`, `folds.json`).
  The draft remark's ⚡ button follows its choice: "⚡ Answer now" or "⚡
  Change the text now" (`remark.mode`); `wait` prints ANSWER NOW or FOLD
  NOW. Claude answers either with `remark-fold <t> <key> "<text>"`; for an
  answer the box shows the text as Claude's reply (no ✎), rendered as HTML
  (PG21, G52 A: answers to "Answer now" are HTML); the "what" of a text change
  stays plain, escaped text after ✎.
- **Folded-in markers jump and go** (PG12: G22 D): when a fold appears that
  this browser has not seen, the page opens its section, scrolls to the
  changed passage (or the no-change box) and highlights it with a soft yellow that fades out in about 4 s (no border); the ✎ hover works
  then. Your next request in that tab (Send, Send now, Fold in now, a new
  remark) retires it (`localStorage discuss:foldseen:<t>`: `shown` → `gone`;
  this replaces the earlier "after the next round" rule). "Show changes from
  remarks (✎)" brings them back.
- **Remarks as a micro chat** (PG11: G20): a sent or folded remark box shows
  its thread (You / Claude with times, "is writing …" while Claude has it)
  and a Reply field: "➤ Send now" posts it at once (`POST /t/<t>/reply` →
  `answers/thread-<key>.json`) and wakes the tab's `wait` ("REPLY NOW in
  thread <key> … || before: … || new: …"); "With next Send" keeps it as a
  dashed draft (`draft.thr`) that goes with the round and is printed by
  that `wait` as "reply in thread …". Claude answers with `parley.sh
  thread-answer <t> <key> "<html>"` (clears the "working" line). A box
  with a chat does not retire, but a chat folded in after its last
  entry disappears at once (the changed passage carries the ✎ marker; seen
  per fold, `key@time`). Text typed in the reply field but not sent goes
  with the fold as the chat's last entry (`POST /reply {fold: true}`,
  printed only in the fold line). Each chat has "Change the text from this chat:
  Now | With next Send" (Now wakes the listener at once; `POST /t/<t>/fold {key}`, also for remarks
  already folded once): `wait` prints the remark with the whole chat
  ("|| chat: …"). "Delete chat" removes the thread and hides the box
  (`answers/dismissed.json`, served as `_dismissed` in `/threads`); the
  remark stays in "Your notes in this tab". `GET /t/<t>/threads` serves all threads.
- **Answers as a chat** (PG6: G11): `parley.sh reply <t> <id> <round>`
  appends an answer box marked with its round (`data-round`; older boxes
  are matched by "round n" in their title). The page shows each box under
  "Earlier rounds" (or "Your answers") right after your note of that
  round, titled "Claude": note, answer, round by round. A box whose
  round has no note stays in the question text.
- **Kept choice** (PG2: K1, R4): a question that stays open starts the
  next round with the choice last *sent* for it, if it was sent without
  "Decided" (read from `answers/`, so it works in any browser). A line
  says "Pre-selected: your choice of round n". "clear choice" stores an
  explicit empty choice, which wins. Sent untouched (no Decided, no note)
  the answer carries `"unchanged": n`; `wait` prints `· unchanged since
  round n`.
- **Reopen** (PG2: G5, R3): every resolved question has "Reopen" (two
  clicks, so a misclick costs nothing; disabled while the round is sent).
  The question moves to This round at once, tagged "reopened", with
  "Undo reopen". The page never writes `discussion.json`: the server
  writes `answers/reopen-<id>.json` (`POST /t/<t>/reopen {id, undo}`,
  only for a resolved question of an unsent round; `GET /t/<t>/reopens`
  lists them). The next Send marks it `"reopened": true` (`wait`:
  `· REOPENED by you`). Every CLI command reads the files as open
  questions (`status`: "(reopened by you)"; `check`/`close` count them
  as open); the next command that writes `discussion.json` folds them in
  and deletes the files. Nothing is lost: the old decision and spec move
  into the question's `reopened` list, shown on the page.

## Settings (PG4: S1, R2)

The **⚙** button at the right end of the tab bar opens the Settings page
(address `/settings`, a view of its own: polling never sends it back to a
topic). Settings apply to **all projects and servers** and live in
`settings.json` next to `parley.py` (git-ignored: the repo is public),
written atomically under a lock (`.settings.lock`). A change is saved at
once ("✓ saved"); other open pages pick it up within 2 seconds
(`settings` stamp in `/api/stamps`).

| Setting | Values | Default | Used by |
|---|---|---|---|
| `herald_policy` | `off`, `need`, `done` (need + done), `all` (need + done + info) | `done` | `parley.sh herald` (PG5) |
| `herald_last` | last policy other than `off` | `done` | "herald on" returns to it |
| `notes_shown` | 5–500 | 30 | General tab (PG3) |

`GET /api/settings`; `POST /api/settings {key: value}` (Host/Origin/JSON
checks, known keys only, types checked, 400 otherwise). CLI:
`parley.sh settings` prints them; `parley.sh settings herald on|off`
(what "herald on/off" in the chat does, R1), `settings herald-policy
off|need|done|all`, `settings notes <n>`.

## Herald (PG5: S2, H1, R1, R2)

Claude ends **every turn** with a label:
`parley.sh herald --kind need|done|info|quiet "<one sentence>"`
(need = the user is needed, done = work finished, info = progress,
quiet = nothing for the user). The wrapper writes the marker
`.herald-last` (git-ignored) and calls the real `herald` only when the
policy (Settings, `herald_policy`) lets that kind ring:

| Policy | need | done | info | quiet |
|---|---|---|---|---|
| `off` | – | – | – | – |
| `need` | 🔔 | – | – | – |
| `done` (default) | 🔔 | 🔔 | – | – |
| `all` | 🔔 | 🔔 | 🔔 | – |

**Stop hook** `hooks/stop-herald.py`, installed in the cyrodracs workspace
(`~/development/cyrodracs/.claude/settings.local.json`): when Claude wants
to end a turn, it looks for the label since the turn's start (the last
real user entry; tool results also count as "user" entries in the
transcript and are skipped). It accepts `parley.sh herald --kind …` or a
plain `herald`, also inside `cd x && …`, or a `.herald-last` newer than
the turn's start (the transcript is written late). Missing → it blocks
once with the instruction; `stop_hook_active` prevents a loop. It is
silent when the policy is `off` and lets the turn end on any error.
Limits: it does not run when the user interrupts (Esc) or for subagents;
heralds inside one long turn (one per Work phase) cannot be enforced by
it; sessions started outside the workspace folder have no hook (the
policy still applies to every `parley.sh herald`).

"herald on/off" in the chat = `parley.sh settings herald on|off` (R1).

**Answers in General ring once per turn** (PG7: G13; changed by PG14: G25 A): `parley.sh
answer general <note> <html>` does not ring by itself. It stores "General: Claude answered your
note about <topic title>" in `.herald-answer` (git-ignored). Claude's end-of-turn `herald` then
rings its own sentence and drops the stored one, because it says more. Only if the end-of-turn
kind does not ring under the policy (e.g. *quiet*) does the stored sentence ring, as kind *need*.
A stored sentence older than 15 minutes is dropped.

## The Work tab (implementation)

Decided 2026-12-14 (round 17, W1–W4): `projects/<project>/work/` (`"kind": "work"`)
lists **all implementation phases of all topics** in the order they must
run, each with `id`, `topic`, `title`, `deps`, `size`, `state` (`planned`
= plan not approved yet, `approved`, `queued`, `running`, `done`,
`failed`, `needs` = needs the user, `waiting` = waits for the user, PG15) and, while worked on, `steps`,
`current`, `checks`, `report`. Optional fields (PG15; a phase without them works as before):
`wait` ({reason, topic, q}), `by_claude`, `findings` + `findings_file`, `commit_rule`, `commits`
([{repo, hash}]), `pushed` (PG17), `started_at`, `run_since`, `real_s`, `real_partial`, `done_at`, `check_level`
(impl-speed S1); on the Work topic itself `select` ({n, ids}) and `checkpoints` (see Check plan below). All `phase` commands take the Work topic's file lock (`.lock`), since
several agents write phases at once.

- The user ticks phases and presses **Start selected**: that is the
  explicit start. Ticking a phase also ticks its unfinished prerequisites
  (notice shown); a prerequisite whose plan is not approved blocks it.
  Unticking also unticks what depends on it.
- Start writes `answers/round-<n>.json` with `"start": [ids]`; Claude
  waits for it with `parley.sh wait work <n>` like for any round.
- Claude runs the selected phases one after another and stops at the
  first failing check or at a question only the user can answer
  (`state: needs`, herald). Progress:
  `parley.sh phase <id> state running "<now>"`, `… steps "<s1>" "<s2>"`,
  `… step <n>` (done), `… check backend "412 ✓"`, `… report "<html>"`,
  `… state done`. When the run ends, `parley.sh round work` opens the
  next start.
- A phase's plan is approved in its topic tab (a question); Claude then
  sets its state to `approved` here.
- **Stop after this phase (K3)**: while phases run, the Work tab shows the
  button; it writes `work/stop-requested`. Between phases Claude runs
  `parley.sh stopped` (exit 0 = stop requested, the file is cleared) and
  then stops, reports and opens the next start round.
- **Order (PG15, G30 A)**: the open phases come first (running, then waiting for you / needs
  you / failed, then the rest in run order); the done phases follow, newest first (by
  `done_at`, older ones by their place in the list). The sidebar uses the same order.
- **One list (PG16, G38 A; three parts since PG17, G39 A + G40 A)**: every phase appears once,
  as a row in one of three parts:
  1. **Open (n)**: every phase not done.
  2. **Ready for commit / push (n)**, open by default: done phases that are not completed:
     not committed ("not committed" + "commit" tick box) or committed but not pushed
     ("committed, not pushed", the commit hashes if any, + "push" tick box).
  3. **Completed (n) · newest first**, folded: done, committed and pushed (`pushed: true`).
     **Old phases**: a done phase without `done_at` (finished before PG15 recorded it) counts
     as Completed whether or not it carries `committed`, since commits and pushes were then
     handled in the chat; a phase with `done_at` follows the rule strictly.

  **By topic (PG18, G41 A)**: inside each part the phases are grouped by parley topic: a
  foldable heading per topic with the topic's title as the tabs show it ("CW51A: fix what
  testing found", "Discussion tool", …), a green left border and "▶ running" when one of its
  phases runs, orange and "⏸ waiting for you" when one waits. In the Open part the heading
  carries the topic's totals line (see "Totals and time"); in Ready / Completed it shows the
  count. Topics come in the part's order (where their first phase comes), and within a topic
  the part's order stays (running first in Open, newest first in Completed). A topic group is
  open by default when the topic has a running phase or one waiting for you, and always in
  Ready for commit / push (G44 A: its tick boxes stay visible); you can fold any
  group, and that is kept per part + topic (`_g:<part>:<topic>` in `discuss:phopen`, part =
  `open`, `ready`, `done`; only your own folding is stored, so a default stays a default).

  The sidebar shows the same three parts, each grouped by topic (part → topic → phases; the
  topic line links to its group). A row holds the tick box (▶ running, ⏸ waiting, ✓ +
  "commit" or "push" box when done and not completed), id, title, state and time on one line (PG23: the
  title is shortened with "…", state and time never; the topic is the group heading, no tag), and below it:
  current step, progress bar, "ticked by Claude", "started by Claude on your word", waiting
  reason + link, commit rule, "waits for". Narrow window (≤ 700 px): the time line gets its own row
  under the title, still one line. Its **▸/▾** toggle opens a body below the row: now,
  steps ✓/▶/○, done when, checks, report, findings, plan/real and commits (any phase, also a
  queued or planned one). A running phase is open by default; the open/closed state of each
  phase and of the Ready and Completed parts is kept in the browser (localStorage `discuss:phopen`,
  `{id: 1|0, _ready: 1|0, _done: 1|0, "_g:<part>:<topic>": 1|0}`; `_done` = Completed, `_g:` = topic groups, PG18). A closed phase whose body changed since you last opened it shows
  "changed". A link to a phase (sidebar, status strip "open in Work ›") opens its row (and
  its part and topic group). "Collapse all" closes all rows, "Open phases" opens the open ones
  (and their topic groups). The per-topic totals sit on the topic headings of the Open part
  (PG18; no separate lines above the list); there is no second "Steps, progress and
  reports" list any more.
- **Claude ticks for you (G31 A)**: `parley.sh phase-select <id> [<id> …]` ticks phases in
  your Work tab (with their unfinished, approved prerequisites; one that is planned, done or
  running is refused). It writes `select: {n, ids}` into `work/discussion.json`; the page
  merges each new `n` once into its tick draft (`draft.sel`; your own unticks stay), marks
  the rows "ticked by Claude" and says "Claude ticked … for you: press Start". Only Start
  starts. When you tell Claude in the chat to start, it runs
  `parley.sh phase <id> started-by-claude ["<now>"]` (= state running + `by_claude`) or
  `… state running "<now>" --by-claude`; the phase shows "started by Claude on your word".
- **Waiting for you (G32 A)**: `parley.sh phase <id> waiting "<reason>" [<topic> [<question id>]]`
  sets state `waiting` ("waiting for you", orange) with the reason and a link ("answer W4 in
  CW51A ›", or "open <topic> ›"); the Work tab title gets an orange badge "⏸ n" while any
  phase waits (`needs` counts too). Any other state clears the reason.
- **Findings (G33 A)**: `parley.sh phase <id> findings <file.md>` copies the file's text into
  the phase; its row body shows it as HTML (headings, lists, bold, italic, code, links,
  tables; a small built-in converter, no library). Run it again after the file changed.
- **Totals and time (G34 A, since PG23 G54 A)**: two times. **Human time** = the size text in
  brackets ("L (5.5–6 h)", "M (3 h)", "S (30 min)", "S (½ h)"; a bare "S" has no hours).
  **Claude time** = human estimate (midpoint of a range) × factor; factor = median of real ÷
  human estimate over the last 12 done phases (by `done_at`) that have a real time (`real_s`,
  not `real_partial`); 1 while there is none. It is recomputed on every redraw. A running phase:
  claude time left = claude estimate − time running, never below 5 min. Shown everywhere as one
  line: Font Awesome clock (`fa-clock-o`) with the subscript "claude" in its colour, bold and
  green, first; then "(clock<sub>human</sub> …)" small and grey in brackets. Claude times are
  rounded to 5 min ("10 min", "1 h 10 min"); clock times as "23:52" (with weekday from 18 h on).
  Hover on any claude time: the factor, how many phases, the range of their ratios and the
  "left" rule. Places: green strip ("≈ 15 min left · done ≈ 23:52 (human 7.5–8.5 h)"), blue line
  ("all done ≈ 01:10" first: all running or queued phases of all topics), topic heading in the
  Open part ("▾ title ▶ running · 7 of 12 done", then "≈ 1 h 10 min left · done ≈ 00:05 (human
  15.5–17 h)"; working non-stop; human left counts a running phase with its open steps only),
  phase rows (open: "≈ 10 min (human 1.5 h)"; running: "≈ … left"; done: "done 21:58" and "took
  28 min (claude est. 15 min · human 2.5–3 h)", plus the tag "slower than claude" when the real
  minutes exceed the shown estimate). **No time info wraps or is shortened**: times are nowrap;
  only the text before them (titles, step text, job list) is shortened with "…" (flex,
  min-width 0, text-overflow). Real time is recorded by
  the CLI: the clock runs only while the state is `running` (`run_since`, `real_s`; waiting
  pauses it); `done_at` on done. A phase that was already running before PG15 shows "≥ …"
  (`real_partial`). The row body still shows "Plan … · real …".
- **Commit rule (G35 A)**: each phase shows "commits itself" (`commit_rule: self`, approved
  plan; default for topic cw51a) or "commits on your tick" (`tick`; default elsewhere);
  `parley.sh phase <id> commit-rule self|tick` sets it. Done phases show the commits per repo
  (`parley.sh phase <id> commits "<repo> <hash>" ["<repo> <hash>" …]`, also sets
  `committed`), "not committed", "committed, not pushed" or "pushed" (PG17; an old phase without
  `done_at` just "committed").
- **Status strip (G36 A)**: in every tab, above the background-jobs line at the bottom: a
  green strip per running phase, one line (PG23): "(fa-cog) CW51A · W5b title · step n of m ·
  running 12 min · now · next: <id>" (the whole text links to the phase in the Work tab and is
  shortened with "…"; next = the following phase of the Start that contains it), progress bar
  (from 900 px on), then the times (see Totals and time); and an orange one per waiting phase
  ("(fa-pause) CW51A · W5b waits for you · reason · answer ›", linking to the topic/question). Hidden
  when nothing runs or waits. Background jobs stay in the jobs line below it.
- **Commits** (W5 = A, round 18): a done phase that is not committed has a
  "commit" tick box; Start sends `"commit": [ids]` along. Ticking it is the
  user's commit command: Claude makes a local commit in each repo the
  phase touched, message from the phase report, and sets `committed:
  true` (`parley.sh phase <id> committed`). Never a push on a commit tick.
- **Pushes** (PG17, G39 A): a done phase that is committed but not pushed has a "push" tick
  box; Start sends `"push": [ids]` along (next to `"commit"`; the button reads "Start
  selected (n) · commit (n) · push (n)"), and `parley.sh wait work …` prints
  `PUSH phases: <ids>` after `COMMIT phases: …`. Ticking it is the user's push command:
  Claude pushes the phase's commits and runs `parley.sh phase <id> pushed` (sets `pushed:
  true`, and `committed`); the phase moves to Completed. A push asked for in the chat ends
  the same way.
- **Check plan (decision impl-speed S1, 2026-12-23)**: a run plan has a check plan, reviewed
  with the plan before Start. Each phase may name its minimum check level, `check_level`
  (`L1`…`L4`; L2 = fast gate, L3 = full gate, L4 = release gate; `parley.sh phase <id> level
  L3`, `level -` removes it); its row shows it as a small badge before the title. Phases are
  grouped into **check points**: one gate run after a group, at the highest level of the group.
  They live in their own list `checkpoints` on the Work topic (not in `phases`, so every count,
  tick, time estimate and the status strip stay phases only, and Work data without check
  points renders unchanged): `{id, kind: "checkpoint", topic, level, after: [phase ids], why,
  state, result, at, title?}`, state `planned` / `running` / `green` / `red`.
  `parley.sh checkpoint CP1 add cw51b-bugs L3 "BF1,BF4" "<why>"` adds it (again: updates
  topic, level, after and why, keeps state and result; refuses unknown phases and levels; notes
  a phase whose `check_level` is above the check point's level); `… state running`, `… state
  green|red "<gate result>"` (planned/running without a result clear the old one), `… remove`,
  `… show`. The page shows a check point as a slim bar right after the phase of its `after`
  list that comes last in run order, wherever that phase is listed (Open, Ready, Completed;
  inside that phase's topic group): "○/⟳/✓/✗ Check point CP1 · L3 · after BF1 + BF4", the
  state on the right, "why: …" and the gate result below (dashed grey = planned, green =
  running/green, red = red). One whose phases are all unknown shows at the end of the Open
  part. The sidebar lists it under that phase. Check points have **no tick box**: they are
  not started on their own but run inside the run after their phases; `parley.sh status work`
  lists those that are not green.
- **Gate hook** (impl-speed r9): a gate reports its own check point, so the Work tab updates
  without an agent doing it by hand. The contract: whoever starts a gate for a check point sets
  `PARLEY_CHECKPOINT=<id>` (e.g. `PARLEY_CHECKPOINT=GCP1 photracs/tools/gate.sh fast`); the gate
  then calls, only if that variable is set and `parley.sh` exists (`$PARLEY_HOME` or
  `~/development/parley`), `parley.sh gate-report <id> start "<mode>"` at its start and
  `parley.sh gate-report <id> end <exit code> "<one-line summary>"` at its end. `start` sets the
  check point `running` (clears the old result, records the start); `end` sets `green` (exit 0)
  or `red`, with the summary, the minutes taken and "reported by the gate" as its result.
  `gate-report` never fails its caller: an unknown check point or a broken file prints a line on
  stderr and exits 0. The gate code lives in the code repos (each repo knows its own suites);
  parley only offers this command.

**Known limits (tool review 2, 2026-12-14):** `open <t>` with a page
already open does not switch that page to `<t>`; Start in the Work tab
locks it until Claude runs `round work`, also when it carried only a note;
a phase in state `needs` is set back to `approved` by Claude after the
user's answer; "stop after this phase" exists since K3.
Draft field names `gen`, `sel`, `commit`, `push`, `about`, `gtext` must not be
used as question ids. Redraws run one after another (an older one can
never overwrite a newer one).

## Notes sent with a round (round 35)

The sidebar always lists **This round** (round 36), also when no question
is open ("No questions open"), with a link "✎ Your note to Claude" to the
note box. Marks per question: • open, ◐ option chosen but not decided,
✓ decided. A section **Notes** (round 44) links to the boxes "Your notes
in this tab" and "Your notes from General", with the number of notes, or
of those still without Claude's answer ("2 open").

**Answering a question** (round 44): pick an option, optionally write a
note, and tick **Decided** when Claude may close the question (the box is
greyed out until an option is chosen). Clicking the chosen option again,
or "clear choice", removes the choice (and Decided). The progress line
reads "n of m answered, k decided"; the page sends
`{choice, decided, note}` per question.

The free note under a round's questions gets its answer in the same tab:
box "Your notes in this tab" under the intro (the newest 6, newest first, the newest
open), each note with Claude's answer under it. Claude:
`parley.sh noteanswer <topic> <round> "<html>"` (file
`answers/round-<n>.reply.html`). Rule: every such note gets an answer
there, not only in the intro.

**Micro chat under answered notes** (PG20, G47 A): under Claude's answer to
a round's note (here) and to a General note (General tab) the page shows the
same micro chat as under remarks (see "Remarks as a micro chat"): Reply
field, "➤ Send now", "With next Send", Delete for kept drafts, "Delete chat"
(the note and its answer stay; no "Change the text" there). Thread keys:
`note-<round>` (a tab's round note; `answers/thread-note-<round>.json` of
that tab) and `gnote-<note id>` (General note; in `projects/<project>/general/answers/`).
Claude answers with `parley.sh thread-answer <t> note-<round> "<html>"` or
`parley.sh thread-answer general gnote-<note id> "<html>"` (the key is
checked). `wait <t> <round>` prints the replies like remark replies, with the
note's start and Claude's answer start as context:
`REPLY NOW in thread note-46 · note of round 46 >>> note: <note…> // your answer: <answer…> || before: … || new: …`
("reply in thread …" when it went with the round's Send). In a tab whose
round is sent, the chat shows without a Reply field (as for remarks).
General has no rounds: `wait general` (`newnotes`) also wakes on any reply
in a General note chat and prints, after the new notes, a header line and
`REPLY NOW in thread gnote-<id> · General note <id> (about: <topics>) >>> note: … // your answer: … || …`
("reply in thread …" for replies kept "With next Send": they go with the next
General Send, also when the note box is empty). A topic tab's "Your notes
from General" shows "Chat in General (n entries) · reply there" under such a note.

**Typed replies go with Send** (PG24, G57 A): a chat reply that is only typed into a reply box (not yet "Send now" or "With next Send") is sent with the main Send of the tab (round Send, and in General the note Send), as if "With next Send" had been pressed; the box is emptied.

**Answers end the working state** (PG25, G59 A): `remark-answer`, `remark-noted`, `thread-answer`, `remark-fold` and `noteanswer` end the working sign at once. When nothing of the sent round is left (every remark answered or noted, its note answered, every question note replied to with `reply`, no decided question still unresolved), they also start the next round and print `round N settled: next round M`; then no `round` call is needed.

**Reply link** (PG21, G49 A): a note chat with no entries, no kept draft and no typed text shows only a
small "↩ Reply" link under Claude's answer; a click opens the reply box (for this page view). A chat with
entries (or a kept draft) is always open. "Delete chat" removes the entries and goes back to the link (the
key stays in `dismissed.json`, which note chats ignore). In a tab whose round is sent, an empty note chat
shows nothing (no link). (PG21's quoted questions in the one note chat, G50 A, were replaced by PG22; old
entries with a `quote` still show it.)

**Remarks on note answers and chat replies, nested to depth 3** (PG22, G50 C): Claude's answers to notes
(round notes in "Your notes in this tab", General notes) work like sections, and so does Claude's text in
every micro chat (under section remarks, under these remarks, and the PG20 note chat). Select text (3+
characters) → "💬 Remark" → the remark box of the sections with all modes (Answer me / Change the text /
Just so you know) and "⚡ Answer now / Change the text now / Send now"; in a round tab an unsent draft goes
with the next Send, in General only ⚡ exists (no rounds). Each selection is its own remark with a numbered
yellow mark and its own box and micro chat, nested right under the passage: under the answer for a note
answer, inside the chat right after the reply for a chat reply. Labels: 1, 2 on an answer; 1.1, 1.1.1 in
chats (counted per place in send order; drafts last; ↩.1 in a PG20 note chat; under a section remark
`<n>.1`). Depth: a section or note answer is level 1, every chat inside adds one; text in a level-3 chat
cannot be remarked (no button). Boxes by level: yellow, violet, blue.
- **Data**: nothing new, only scopes. A remark's `scope` is `n-<round>` (answer to that round's note),
  `gn-<note id>` (answer to a General note) or `c-<chat key>` (Claude's texts in that chat: the remark's
  first answer and Claude's chat entries; marks only match there, `.cl-t`, not in chats nested inside).
  Keys, files and commands are those of section remarks (`<round>-<n>`, `now<ms>`, `remarks-<r>.json`,
  `folds.json`, `thread-<key>.json`). Question ids may not start with `n-`, `gn-`, `c-` (`ask` refuses).
  General keeps its remarks in `projects/<project>/general/answers/`.
- **Page**: `.reply[data-rscope]` marks a note answer, `[data-chat=<key>][data-lv]` a chat box;
  `secOf(scope)` finds either (or a section). Boxes of these remarks stay after a text change (the chat
  goes on): "✎ Text changed: reply in chat 1.1" (or "the answer"); the changed passage carries the ✎
  marker, hover shows the remark and "Before: …" as in sections. A click on a mark jumps to its box and
  flashes it; "↑" in a box jumps back to the mark; closed `<details>` (older rounds) open first. A round
  or General note whose answer carries remarks is always listed (not only the newest 6 / n). Delete chat,
  "✓ noted", the remarks list work as in sections. "Change the text from this chat: Now | With next Send"
  exists for every remark chat (General: Now only); not in the PG20 note chat itself.
- **`wait` lines** say where a remark sits, with the chain up to the note answer or section, and which of
  Claude's texts holds the quote (`<chat key>:answer` = the remark's first answer, `<chat key>:<i>` = entry
  i of that chat): level 1 `ANSWER NOW now17… · remark 1 · in your answer to General note <id> (about: x)
  >>> "quote" // text`; level 2 `… · remark 1.1 · on your reply in chat 1 (now17…:answer) ← remark 1
  "quote" in your answer to … >>> "quote" // text`; level 3 adds one more `← remark 1.1 …`. Round remarks
  print `remark <n> · label 1.1 · …` (`<n>` is what `remark-answer` takes). Text changes add
  `|| rewrite: parley.sh rewrite <t> <target> "<html>" with the changed passage in <span class="folded"
  data-fold="KEY">…</span>, then parley.sh remark-fold <t> KEY "<what changed>"`. Chat replies:
  `REPLY NOW in thread <key> · remark 1.1 · on your reply in chat 1 … || new: …`. `wait general` also
  takes these remarks (fold requests of General) besides new notes and chat replies.
- **Commands**: answer as for sections: `remark-answer <t> <round> <n>` (sent with a round),
  `remark-fold <t> <now-key> "<html>"` (ANSWER NOW), `remark-noted`, `thread-answer <t> <key>`. New:
  `parley.sh rewrite <t> <target> "<html>"` rewrites the text a "Change the text" remark sits in, without a
  ring: `n-<round>` (`answers/round-<r>.reply.html`), `gn-<note id>` (General answer), `<chat key>:answer`
  (a remark's first answer: `remarks-<r>.json` or `folds.json`), `<chat key>:<i>` (Claude's entry i in
  `thread-<key>.json`). Then `remark-fold <t> <key> "<what changed>"` as always. `remark-fold` keeps an
  earlier answer of a now-remark when its chat later changes the text (`answer`, `asked` in `folds.json`;
  the mode then is `fold`).

**Keeping the place** (PG22b, G55 A): the page is redrawn from scratch after every action and whenever a
poll brings a change (Claude's answer, a note above, a job line). Before a redraw it notes an **anchor**: a
chain of elements with a stable key (`id`, `data-chat`, `data-rscope`, `details[data-dk]`), innermost first,
each with its top on the screen; after the redraw the first one still shown gets that top back (instant
scroll, no smooth scrolling). The anchor is
- for an action, the box it was done in: Send now / With next Send / deleting a kept reply / Delete chat /
  "Change the text" (Now, With next Send, Undo) keep the chat box (`[data-chat=<key>]`); "⚡ Answer now"
  of a draft keeps its place for the box that replaces it (`#rb-<new key>`, the key comes from `POST fold`);
  a new remark (💬 Remark, ✎ note) keeps the box or text you selected in; Delete of a draft and ↩ Reply
  keep what is around them;
- otherwise (polls, Send of a round or note) the focused text field (inside a chat: its chat box), else the
  element in the middle of the screen; at the very top of the page nothing (the page stays at the top).
Then the field to type in next gets the focus (the reply field after Send now / With next Send / ↩ Reply,
the new remark's field) and is scrolled into view only if it, with its buttons, is off the screen (above
the green strip / jobs line); a focused field keeps its focus and cursor through every redraw. Images
loaded after the redraw correct the place again for 5 s unless you scrolled; a redrawn image keeps its old
height until it is loaded. Open/closed `<details>` keep what you chose while the page is open (`data-dk`:
`rn-<round>` and `rnow` in "Your notes in this tab", `blk-<id>` "Show: …", `uml-<id>` PlantUML source).
A new text change from a remark (PG12) still jumps to the changed passage, but only when it is off the
screen; otherwise it only flashes. A tab switch keeps nothing (the tab's own remembered place, G3).

## Background jobs (round 33)

Long jobs Claude starts for a topic (rubber-duck reviews, test runs) show
in that tab, at the top: a box "Background jobs" with title, a moving
bar and "running for n min"; finished ones with ✓ and a link to the
result for a day (the page hides finished jobs after a day; the file
is pruned at the next `job` call). Kept apart from the working sign (round 34): ⟳ on a
tab means only "Claude itself works on this topic now"; a running
background job shows as a separate blue badge "◷ n" on the tab, and, like
the Claude console's "2 background agents running", a dark bar at the
bottom of the page lists every running job of all tabs (click: go to
its tab; running and waiting Work phases have their own strip above it, PG15).

**The dark bar shows the total, grouped (PG19, G45 A)**, like the Claude console counts its
background tasks, always shown (round 132), e.g.
"(clock<sub>claude</sub>) all done ≈ 01:10 · (fa-tasks) 5 background jobs: 1 implementation phase · CW51A: Review 5 (12 min) · app servers: backend 8090,
web app 8383 · Claude listens on 8 tabs"; with nothing at all: "(fa-tasks) no background jobs". One line (PG23):
the clock time comes first (when all running or queued phases are done, claude time, hover =
how it is computed; only while there are such phases), the job list after it is shortened with "…". The parts:

- **implementation phases**: the number of running jobs of the topic `work` (`parley.sh job work
  start <phase id> …`), linked to the Work tab. Their details are not repeated here (PG18, G43 A):
  they are in the green strip.
- **other jobs**: running jobs of every other topic (rubber ducks, test runs, …), each with its
  tab (link), title and age, as before.
- **app servers**: what Claude registered with `parley.sh service start <name> "<text>"`
  (e.g. `service start backend "backend 8090"`), removed with `service stop <name>`;
  `service list` prints them. Stored per project in `projects/<project>/services.json`
  (`[{name, text, started}]`); the text is shown, name and age in the tooltip. Claude calls
  `start` when it starts an app server in the background and `stop` when it stops it
  (parley does not check whether the process still runs).
- **listeners**: the tabs on which a `parley.sh wait` runs (the "● Claude is listening" state),
  shown as one entry "Claude listens on n tabs" (the tab names in the tooltip); needs no
  registration.

The total counts each phase, other job and app server once and the listeners as one entry
(they are one group: "5" in the example = 1 + 1 + 2 + 1). The "◷ n" tab badge and the Work tab's own jobs box
are unchanged. `/api/stamps` carries `jobs` (running ones per topic). Claude:
`parley.sh job <topic> start <id> "<title>"` when it starts one,
`… done <id> "<result html>"` (or `fail`) when it ends. Data:
`projects/<project>/<topic>/jobs.json`. Rule: every background job for a
topic gets a job entry, in every topic it concerns.

## The General tab (round 21, G1/G2 = A)

It lists the newest notes only (Settings "Notes shown", default 30; PG3, G1), in the list and the sidebar, with "Show all n" for the rest.

`projects/<project>/general/` (`"kind": "general"`), always the first tab, **never
locked**: the user can send a note at any time, also while Claude works on
a topic. Each note says what it is about: a topic, "New topic" or "By the
way"; "About" takes one or more entries (several topics at once;
"By the way" stands alone). Notes are files `notes/<id>.json` (POST `/t/general/notes`, same
origin checks); `GET /t/general/notes` lists them with Claude's answers.

- **One session listens to General (K2)** and passes notes on to the
  sessions or topics they are about; a second `wait general` exits with
  code 3 while the first one lives.
- **About (K4)**: nothing pre-ticked except the tab the user came from;
  sending needs at least one tick.
- Claude listens with `parley.sh wait general` (no round): it returns
  every note not yet taken and marks it taken (`notes/<id>.taken`).
  Keep one running for the whole session.
- Quick buttons under the note box fill in common requests ("Rubber-duck
  review, please", "Where do we stand?", "What are you doing right now?");
  together with "About" they say what for. A rubber-duck request for a
  topic (the page refuses to send it with "By the way" or "New topic" and
  asks for the topic): Claude starts a review agent and brings its result into that
  topic's next round.
- A note about a topic also shows in that topic's tab ("Your notes from
  General", with its state: not picked up / ⟳ working / answered), and the
  topic's tab shows ⟳ while the note has no answer.
- Claude answers under the note: `parley.sh answer general <id> "<html>"`.
  About a topic: the note goes into that topic's next round, the answer
  says so. New topic: Claude opens a tab and links it. By the way: the
  answer itself (longer ones become a topic); plus one line in the chat.
- Remarks on selected text of an answer, nested chats (PG22, see "Remarks on note answers and chat replies").
- Under each answer: a micro chat (PG20, key `gnote-<note id>`, see "Micro
  chat under answered notes"); `wait general` returns its replies too.

## "Claude is working" (round 17; K1 of round 25)

**Only what Claude sets counts (K1):** the tab shows a turning ⟳ and the
line under the status reads in bold "⟳ Claude is working on this: <what
now>" exactly while `projects/<project>/<t>/.doing` holds a text. `wait` sets
"reading your answers" when a round arrives; `parley.sh round <t>` clears
it; a new `wait` does not. Background jobs are not shown here but as
jobs (see Background jobs, round 34). The General tab never shows ⟳: each
note there shows its own state (code review 3). One state at a time: your turn / Claude
is working / Claude is listening / nobody listening. Claude
sets the text with `parley.sh doing <topic> "<text>"` and should do so
at each larger step; it shows whether or not a wait runs, for 3 h at most.
`parley.sh doing <topic> ""` or `parley.sh round <topic>` clears it.

**Right after Send (g63 A):** the page bridges the gap until `wait` picks the input up (both poll every
2 s): after any Send (round or Start, remarks, chat replies, "now" remarks and chat replies, a General
note) the line reads "⟳ Sent, waiting for Claude …" and the tab shows ⟳ (not General) until Claude's own
text arrives: the `doing` text changes, the listening `wait` returns, or the topic changes after the
first poll past the Send (an answer, the next round). If no session is listening it reads "○ Sent, but
no Claude session is listening …" instead. Page-only state: a reload drops it.

## A topic

```
projects/<project>/<topic>/
  discussion.json        title, intro, round, overview[], discussions[], questions[]; optional pos (tab position: smaller = further left, right after General; topics without pos follow, by folder name)
  blocks/<id>.html       overview and background blocks (HTML fragments)
  questions/<id>.html    explanation of one question (HTML fragment)
  answers/round-<n>.json written by the page on "Send"
  answers/round-<n>.reply.html   Claude's answer to the round's note (noteanswer)
  notes/                 General only: one JSON per note (+ .reply.html, .taken)
  jobs.json              background jobs (parley.sh job)
projects/<project>/services.json   app servers (parley.sh service, PG19)
  .listener .doing .lock runtime files of wait, doing, CLI (not shown on the page)
  review-*.md            rubber-duck reports a question refers to (optional)
```

```json
{ "title": "Lenses", "round": 14, "intro": "<p>…</p>",
  "overview": [{"id": "overview", "title": "Overview: decisions and the resulting design"},
               {"id": "plan", "title": "Implementation plan: phases"}],
  "discussions": [{"id": "framework", "title": "Framework: parent–child tables",
                   "background": [{"id": "example", "title": "…"}]}],
  "questions": [
    {"id": "r6", "disc": "framework", "title": "…", "state": "open",
     "options": [{"v": "A", "label": "…", "desc": "…", "rec": true}]},
    {"id": "q1", "disc": "framework", "title": "…", "state": "resolved", "decision": "B · the server",
     "spec": "gridElement.md G9.6"} ] }
```

- `state`: `open` or `resolved` (+ `decision`, one line, + `spec`: where
  the decision was written down, `-` if nowhere is needed).
- `next` (optional): one line on what Claude intends to do next (shown by
  `parley.sh status`).
- `overview`: list of blocks (a single id string also works). Keep the
  first one, the overall status, current every round: the user wants the
  whole picture, not only single answers.
- Without `discussions`, a top-level `background` list is one unnamed discussion.
- Broad topics so far (user, 2026-12-14): `general` (notes at any time),
  `discussion-tool`, `framework` (framework changes), `lenses`, `work`.
- Ids of questions and blocks are unique within a topic. Anchors inside
  blocks (e.g. `id="phase-T"`) make plans linkable.
- **UML diagrams always in PlantUML** (user, 2026-12-14): source in
  `blocks/<id>.puml`, rendered with `parley.sh uml <topic> <id>` (the
  docs repo's `tools/plantuml.jar`) to `blocks/<id>.svg`, shown with
  `<div data-uml="id"></div>` (image plus collapsible source). No
  hand-drawn class boxes or ASCII art for UML.
- **Configuration trees** as plain text in `blocks/<id>.tree`, shown with
  `<div data-tree="a"></div>` (one tree) or
  `<div data-tree="a" data-vs="b" data-l1="Today" data-l2="New"></div>`
  (side by side; lines only in b green and bold, lines only in a struck).
  Write a tree once and change it by editing a few lines.
- Inside a question, `<div data-block="id"></div>` shows a background block
  as a collapsible copy, so a question never lacks what it talks about.
- Answers to the user's notes: `<div class="reply"><b>Answer to your note
  (round n)</b>…</div>` appended to the question's fragment. The same box
  without "Answer to" carries a recommendation.
- Useful classes (from `static/page.css`): `grid2`, `grid3`, `panel`,
  `mock` (screen mock-up) with `fld`, `inp`, `inp lock`, `tbl`, `plus`;
  `flow` + `step` (`good`, `bad`) for sequences and plans; `ent` / `erow` /
  `arr` for class boxes with arrows; `read` for two-column explanations;
  `gloss stack` for tables; `pre` for configuration trees; `tag`, `tag ok`.

## Rounds (rules for Claude)

1. **A round begins** when Claude bumps `round` in `discussion.json`.
   Write fragments first and `discussion.json` last (the page re-renders on
   every change).
2. **Round size**: 3–6 questions; ask independent questions together and
   leave questions that depend on this round's answers for the next one.
   **A round ends** when the user presses Send. Claude waits with
   `parley.sh wait <topic> <n>` (run in the background) for every topic of
   the session, also when nothing is open, since a note can come anytime.
3. A choice without doubt → `resolved` + `decision`. A choice with a
   question → answer it in a reply box; resolved unless the answer changes
   the choice. No choice, or a note showing it is not understood → stays
   `open`, rewritten from another angle (new picture, real classes, real
   configuration).
4. Nothing is deleted; resolved questions keep explanation and answers.
5. Every question is self-contained: screens (mock-ups) and the real
   configuration before/after, plain names instead of spec IDs.
6. **Notation of configuration trees**: a header `name : Kind` only for
   pieces with their own name; every line inside `keyword: value`; a ref
   is a value naming another piece (`provider: byMountName`). Explain it
   (background block) before trees are used.
7. Plans: phases as `step`s with anchors, under Where we stand. Approval
   is always offered as two separate options, "approve the plan" and
   "start phase X now"; a phase starts only on an explicit start.
8. Decisions go into the specs as they are made, and the question records
   where (`spec`). A topic folder is deleted only when `parley.sh check`
   passes.
9. Save tokens: only new fragments per round; screenshots only for a new
   kind of layout; reuse blocks by id.
10. A finished topic is **closed** (R1, round 32; replaces "delete" of
    round 9): `parley.sh close <topic>` moves it to
    `projects/<project>/archive/<topic>/`; it disappears from the tabs,
    stays in the backup, and refuses while questions are open or a
    decision has no `spec` (`--force` overrides). `parley.sh reopen
    <topic>` brings it back, for the rare case "closed too early". A
    decided question that comes up again goes into a **new** topic that
    starts from the spec section (archived topics have no page; the backup
keeps them). `close` never touches the fixed tabs General and Work. The page address of
    a closed topic redirects to the start page.
11. Every change to the tool updates this README in the same step.
12. Every note with a question mark gets an answer box
    (`parley.sh reply`). **Only a question sent with "Decided" ticked is
    resolved** (round 44, P1 = A); `wait` prints it as `· DECIDED`. A choice
    without "Decided" (`· NOT decided (keep open)`) is the user's current
    leaning: Claude answers the note and asks the question again in the
    next round, never resolves it. Answers sent before round 44 have no
    `decided` field and count as decided.
    A reopened question (`· REOPENED by you`) is answered like a new one;
    its old decision stays in `reopened`. `· unchanged since round n`
    means the user sent the kept choice untouched: ask again from another
    angle or ask whether it can be decided.
13. Naming questions offer an option `{"v": "other", "label": "Other (write in note)"}`.
14. Options live only in `discussion.json`; fragments do not repeat them as
    HTML (picture and explanation only; a recommendation in a reply box).
15. Claude does not re-read fragments it wrote in the same session; old
    fragments only when a note refers to them.
