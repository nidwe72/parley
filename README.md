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
parley/parley.sh phase <id> state|current|steps|step|check|report|committed|show …
parley/parley.sh job <t> start <id> "<title>" | done <id> ["<html>"] | fail <id> ["<why>"]   # background jobs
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
  Bootstrap is served from `static/vendor/`; no internet needed.
- Endpoints: `/` and `/t/<topic>/` (the page; a closed or unknown topic
  redirects to `/`), `/static/…`, `/api/topics`, `/api/seen/<t>` (age of
  the last poll, for `open`), `/api/stamps` (`topics`: change stamps,
  `tool`: stamp of `static/`, `listening`, `doing`, `jobs`: running jobs
  per topic), `/t/<topic>/<file>`, `/t/<topic>/stamp`,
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
  first visit does the first overview block open by itself. Diagram
  images are keyed by the topic's stamp, so a redraw does not reload them
  and shift the page.
- **Floating Send and Note** (G9, G10): two buttons stacked in the right
  margin, on every topic tab and in Work until sent. "➤ Send" (badge:
  answered / open questions; in Work "▶ Start" with the number selected)
  does exactly what the Send button at the bottom does, including "Send
  anyway"; its messages show above the buttons. "✎ Note" or the key **N**
  (when not typing) opens the general note as a panel where you are; it
  edits the same draft as the note box at the bottom (a dot on the button
  shows a draft), Esc closes it. In General, N jumps to the note box. The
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
  section; "Mark all read" clears both for the tab. Opening counts, also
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
  answer the box shows the text as Claude's reply (no ✎).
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

**Answers in General ring by themselves** (PG7: G13): `parley.sh answer
general <note> <html>` sends "General: Claude answered your note about
<topic title>" as kind *need* (through the policy) and marks the turn as
labelled. For 3 minutes after that, a `herald --kind need|info` is not
sent again ("a General answer already rang"); *done* still rings. Marker:
`.herald-answer` (git-ignored).

## The Work tab (implementation)

Decided 2026-12-14 (round 17, W1–W4): `projects/<project>/work/` (`"kind": "work"`)
lists **all implementation phases of all topics** in the order they must
run, each with `id`, `topic`, `title`, `deps`, `size`, `state` (`planned`
= plan not approved yet, `approved`, `queued`, `running`, `done`,
`failed`, `needs` = needs the user) and, while worked on, `steps`,
`current`, `checks`, `report`.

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
- **Commits** (W5 = A, round 18): a done phase that is not committed has a
  "commit" tick box; Start sends `"commit": [ids]` along. Ticking it is the
  user's commit command: Claude makes a local commit in each repo the
  phase touched, message from the phase report, and sets `committed:
  true` (`parley.sh phase <id> committed`). Never a push; pushing stays a
  chat command.

**Known limits (tool review 2, 2026-12-14):** `open <t>` with a page
already open does not switch that page to `<t>`; Start in the Work tab
locks it until Claude runs `round work`, also when it carried only a note;
a phase in state `needs` is set back to `approved` by Claude after the
user's answer; "stop after this phase" exists since K3.
Draft field names `gen`, `sel`, `commit`, `about`, `gtext` must not be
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
its tab). `/api/stamps` carries `jobs` (running ones per topic). Claude:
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

## A topic

```
projects/<project>/<topic>/
  discussion.json        title, intro, round, overview[], discussions[], questions[]
  blocks/<id>.html       overview and background blocks (HTML fragments)
  questions/<id>.html    explanation of one question (HTML fragment)
  answers/round-<n>.json written by the page on "Send"
  answers/round-<n>.reply.html   Claude's answer to the round's note (noteanswer)
  notes/                 General only: one JSON per note (+ .reply.html, .taken)
  jobs.json              background jobs (parley.sh job)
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
