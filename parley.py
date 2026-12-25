#!/usr/bin/env python3
"""parley: local discussion server (see README.md).

Serves the page template (static/) and one folder per topic (projects/<project>/<topic>/),
receives answers (POST) into projects/<project>/<topic>/answers/round-<n>.json.
Bound to 127.0.0.1 only. Standard library only.
"""
import fcntl
import json
import os
import re
import sys
import time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
PROJECT = os.environ.get("PARLEY_PROJECT", "cyrodracs")  # one project per server for now (P1)
TOPICS = ROOT / "projects" / PROJECT
PORT = int(os.environ.get("PARLEY_PORT", os.environ.get("DISCUSS_PORT", "8765")))
TOPIC_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
         ".png": "image/png", ".svg": "image/svg+xml", ".tree": "text/plain; charset=utf-8",
         ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".eot": "application/vnd.ms-fontobject"}  # PG23: Font Awesome
HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
ORIGINS = {"http://" + h for h in HOSTS}
last_seen = {}  # topic -> time of the page's last poll
# PG4 (S1, R2): app-wide settings for all projects and servers; git-ignored (the repo is public)
SETTINGS = ROOT / "settings.json"
DEFAULTS = {"herald_policy": "done", "herald_last": "done", "notes_shown": 30}
POLICIES = ("off", "need", "done", "all")  # what rings: nothing | need | need+done | need+done+info


def read_settings():
    try:
        s = json.loads(SETTINGS.read_text())
    except (OSError, ValueError):
        s = {}
    return {**DEFAULTS, **{k: v for k, v in s.items() if k in DEFAULTS}}


def write_settings(change: dict) -> dict:
    """Validate and merge `change` into settings.json (flock: two servers share the file)."""
    with open(ROOT / ".settings.lock", "w") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        s = read_settings()
        for k, v in change.items():
            if k == "herald_policy" and v in POLICIES:
                s[k] = v
                if v != "off":
                    s["herald_last"] = v  # "herald on" returns to this one (R1)
            elif k == "notes_shown" and isinstance(v, int) and not isinstance(v, bool) and 5 <= v <= 500:
                s[k] = v
            else:
                raise ValueError(f"bad setting {k}={v!r}")
        tmp = SETTINGS.with_name(f"settings.json.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(s, indent=1) + "\n")
        tmp.replace(SETTINGS)
    return s


def topic_dirs():
    """Real topic folders, sorted; symlinks (old names) are left out."""
    if not TOPICS.exists():
        return []
    return sorted((p for p in TOPICS.iterdir() if p.is_dir() and not p.is_symlink() and p.name != "archive" and TOPIC_RE.match(p.name)),
                  key=lambda p: (_pos(p), p.name))


def _pos(p: Path) -> float:
    """Tab position: "pos" in discussion.json (smaller = further left; General stays first on the page); none = after all set ones, by folder name."""
    try:
        v = json.loads((p / "discussion.json").read_text()).get("pos")
        return float(v) if v is not None else 1e9
    except (OSError, ValueError, TypeError):
        return 1e9


def stamp(folder: Path) -> float:
    """Latest modification time of anything in the topic folder (dotfiles left out)."""
    m = 0.0
    for p in folder.rglob("*"):
        if p.name.startswith(".") or p.suffix == ".tmp":
            continue
        try:
            m = max(m, p.stat().st_mtime)
        except OSError:  # renamed while we looked
            pass
    return m


def read_folds(d: Path):
    """PG10: {"pending": [request + taken], "done": [{key, round, n, quote, text, what, at}]}."""
    pend = []
    for f in sorted((d / "answers").glob("fold-*.json")):
        try:
            x = json.loads(f.read_text())
        except ValueError:
            continue
        x["taken"] = f.with_suffix(".taken").exists()
        pend.append(x)
    try:
        done = json.loads((d / "answers" / "folds.json").read_text())
    except (OSError, ValueError):
        done = []
    return {"pending": pend, "done": done}


def _remark_of(d: Path, key: str):
    """The remark a fold key names: '<round>-<n>' (sent with a round) or 'now…' (sent at once)."""
    if key.startswith("now"):
        try:
            r = json.loads((d / "answers" / f"fold-{key}.json").read_text()).get("remark")
            if r:
                return r
        except (OSError, ValueError):
            pass
        return next((x for x in read_folds(d)["done"] if x["key"] == key), {})
    rnd, _, num = key.partition("-")
    try:
        a = json.loads((d / "answers" / f"round-{int(rnd)}.json").read_text())
    except (OSError, ValueError):
        return {}
    return next((r for r in a.get("remarks") or [] if str(r.get("n")) == num), {})


def _fold_line(d: Path, x):
    r = _remark_of(d, x["key"])
    sc = r.get("scope", "")
    # "again" = change the text from a chat: always a text change, whatever the remark first asked for
    what = ("NOTE NOW (no answer; parley.sh remark-noted <t> <key>)" if r.get("mode") == "note" and not x.get("again") else
            "ANSWER NOW" if r.get("mode") == "answer" and not x.get("again") else "FOLD NOW") if x.get("now") else "fold in (asked later)"
    try:
        th = json.loads((d / "answers" / f"thread-{x['key']}.json").read_text())
    except (OSError, ValueError):
        th = []
    chat = " | ".join(("you: " + _you(e)) if e.get("who") == "you" else ("claude: " + re.sub(r"<[^>]+>", "", e.get("html", ""))[:160]) for e in th)
    rw = _rewrite_hint(d, sc, r.get("quote", ""), x["key"]) if what in ("FOLD NOW", "fold in (asked later)") else ""
    return f'{what} {x["key"]} · remark {_label(d, x["key"])} · {_where(d, sc, r.get("quote", ""))} >>> {_q(r)} // {r.get("text", "")}' + (f" || chat: {chat}" if chat else "") + rw


# ---- PG22 (G50 C): remarks on Claude's note answers and, nested up to depth 3, on Claude's chat replies ----
# A remark's scope says where its quote sits: a section (question id, b-<block>), n-<round> (Claude's answer to the
# note of that round), gn-<note id> (Claude's answer to a General note) or c-<chat key> (Claude's replies in the
# micro chat <chat key>: a remark's thread, or note-<round> / gnote-<note id>). Keys, files and commands stay those
# of section remarks; labels (1, 1.1, 1.1.1) are counted per scope in send order, the same way as on the page.
def _all_remarks(d: Path) -> dict:
    out = {}
    for f in (d / "answers").glob("round-[0-9]*.json"):
        try:
            a = json.loads(f.read_text())
            t0 = time.mktime(time.strptime(a.get("sent", ""), "%Y-%m-%d %H:%M:%S")) * 1000
        except (OSError, ValueError, OverflowError):
            continue
        for r in a.get("remarks") or []:
            k = f"{a.get('round')}-{r.get('n')}"
            out[k] = {"key": k, "scope": r.get("scope", ""), "n": r.get("n"), "t": t0 + (r.get("n") or 0) / 1000}
    fo = read_folds(d)
    for x in fo["pending"]:
        if x.get("remark") and x["key"] not in out:
            out[x["key"]] = {"key": x["key"], "scope": x["remark"].get("scope", ""), "t": int(x["key"][3:])}
    for x in fo["done"]:
        if x["key"].startswith("now") and x["key"] not in out:
            out[x["key"]] = {"key": x["key"], "scope": x.get("scope", ""), "t": int(x["key"][3:])}
    return out


def _label(d: Path, key: str, _all=None, depth=0) -> str:
    """The remark's number as the page shows it: 3 (section, sent with a round), ⚡ (section, sent at once),
    1 / 2 (on a note answer), 1.1 / 1.1.1 (on a chat reply)."""
    a = _all if _all is not None else _all_remarks(d)
    r = a.get(key)
    if not r or depth > 5:
        return key
    sc = r["scope"]
    if sc.startswith(("c-", "n-", "gn-")):
        sib = sorted((x for x in a.values() if x["scope"] == sc), key=lambda x: x["t"])
        i = next((j for j, x in enumerate(sib) if x["key"] == key), 0) + 1
        if not sc.startswith("c-"):
            return str(i)
        pk = sc[2:]
        return f"{'↩' if pk.startswith(('note-', 'gnote-')) else _label(d, pk, a, depth + 1)}.{i}"
    return "⚡" if key.startswith("now") else str(r.get("n"))


def _claude_texts(d: Path, k: str) -> list:
    """Claude's texts in chat k, as (rewrite target, html): the remark's first answer, then Claude's chat entries."""
    out = []
    if re.match(r"^\d+-\d+$", k):
        rnd, n = (int(x) for x in k.split("-"))
        try:
            ra = json.loads((d / "answers" / f"remarks-{rnd}.json").read_text())
        except (OSError, ValueError):
            ra = []
        x = next((x for x in ra if n in x.get("covers", [])), None)
        if x and x.get("html"):
            out.append((f"{k}:answer", x["html"]))
    elif k.startswith("now"):
        x = next((x for x in read_folds(d)["done"] if x["key"] == k), None)
        if x and (x.get("answer") or x.get("mode") == "answer"):
            out.append((f"{k}:answer", x.get("answer") or x.get("what", "")))
    try:
        th = json.loads((d / "answers" / f"thread-{k}.json").read_text())
    except (OSError, ValueError):
        th = []
    out += [(f"{k}:{i}", e.get("html", "")) for i, e in enumerate(th) if e.get("who") == "claude"]
    return out


def _plain(h: str) -> str:
    import html as _h
    return re.sub(r"\s+", "", _h.unescape(re.sub(r"<[^>]+>", "", h or "")))


def _target(d: Path, k: str, quote: str) -> str:
    """Which of Claude's texts in chat k holds the quote (the one "Change the text" rewrites)."""
    q = _plain(quote)
    ts = _claude_texts(d, k)
    return next((t for t, h in ts if q and q in _plain(h)), ts[-1][0] if ts else f"{k}:?")


def _where(d: Path, sc: str, quote: str = "", depth=0) -> str:
    """Where a remark's quote sits, for `wait` lines; for chats the chain up to the note answer or section."""
    if sc.startswith("b-"):
        return f"block {sc[2:]}"
    if sc.startswith("n-"):
        return f"in your answer to the note of round {sc[2:]} (answers/round-{sc[2:]}.reply.html)"
    if sc.startswith("gn-"):
        try:
            ab = json.loads((d / "notes" / f"{sc[3:]}.json").read_text()).get("about") or ["btw"]
        except (OSError, ValueError):
            ab = ["btw"]
        return f"in your answer to General note {sc[3:]} (about: {', '.join(ab if isinstance(ab, list) else [ab])})"
    if sc.startswith("c-") and depth < 5:
        k = sc[2:]
        if k.startswith("note-"):
            return f"on your reply ({_target(d, k, quote)}) in the chat under your answer to the note of round {k[5:]}"
        if k.startswith("gnote-"):
            return f"on your reply ({_target(d, k, quote)}) in the chat under " + _where(d, "gn-" + k[6:])[3:]
        r = _remark_of(d, k)
        return (f"on your reply in chat {_label(d, k)} ({_target(d, k, quote)}) ← remark {_label(d, k)} {_q(r)} "
                f"{_where(d, r.get('scope', ''), r.get('quote', ''), depth + 1)}")
    return f"question {sc.upper()}"


def _rewrite_hint(d: Path, sc: str, quote: str, key: str) -> str:
    """For a text change on a note answer or chat reply: the command that rewrites that text."""
    t = d.name
    if sc.startswith(("n-", "gn-")):
        tgt = sc
    elif sc.startswith("c-"):
        tgt = _target(d, sc[2:], quote)
    else:
        return ""
    return (f' || rewrite: parley.sh rewrite {t} {tgt} "<html>" with the changed passage in '
            f'<span class="folded" data-fold="{key}">…</span>, then parley.sh remark-fold {t} {key} "<what changed>"')


def _you(e: dict) -> str:
    """A 'you' chat entry as text; PG21 (G50 A): a question about selected text in Claude's answer to a
    note carries that text in `quote`."""
    return (f'about "{e["quote"]}": ' if e.get("quote") else "") + e.get("text", "")


THREAD_KEY = r"^(\d+-\d+|now\d+|note-\d+|gnote-\d{8}-\d{6}-\d{3})$"  # remark (PG11) or note chat (PG20)


def _short(s: str, n: int = 200) -> str:
    s = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s or "")).strip()
    return s if len(s) <= n else s[:n - 1] + "…"


def _note_ctx(d: Path, key: str) -> str:
    """PG20 (G47 A): what a note chat is about. note-<round> = the note sent with a round of this tab
    (answered with noteanswer); gnote-<note id> = a General note (answered with `answer general`)."""
    def rd(f: Path) -> str:
        try:
            return f.read_text()
        except OSError:
            return ""
    if key.startswith("note-"):
        f = d / "answers" / f"round-{key[5:]}.json"
        try:
            text = json.loads(f.read_text()).get("general", "")
        except (OSError, ValueError):
            text = ""
        return f"note of round {key[5:]} >>> note: {_short(text)} // your answer: {_short(rd(f.with_suffix('.reply.html')))}"
    f = d / "notes" / f"{key[6:]}.json"
    try:
        n = json.loads(f.read_text())
    except (OSError, ValueError):
        n = {}
    ab = n.get("about") or ["btw"]
    return f"General note {key[6:]} (about: {', '.join(ab if isinstance(ab, list) else [ab])}) >>> note: {_short(n.get('text', ''))} // your answer: {_short(rd(f.with_suffix('.reply.html')))}"


def _thread_lines(d: Path, now):
    """PG11: replies not yet taken (only those sent now, or only those sent with a round; None = both,
    for General, PG20); marks them taken."""
    out = []
    for f in sorted((d / "answers").glob("thread-*.json")):
        try:
            th = json.loads(f.read_text())
        except ValueError:
            continue
        new = [e for e in th if e.get("who") == "you" and not e.get("taken") and (now is None or bool(e.get("now")) == now)]
        if not new:
            continue
        key = f.stem[7:]
        if key.startswith(("note-", "gnote-")):  # PG20 (G47 A): the chat under an answered note
            ctx = _note_ctx(d, key)
        else:
            r = _remark_of(d, key)
            ctx = f'remark {_label(d, key)} · {_where(d, r.get("scope", ""), r.get("quote", ""))} >>> {_q(r)} // remark: {r.get("text", "")}'
        hist = " | ".join(("you: " + _you(e)) if e.get("who") == "you" else ("claude: " + re.sub(r"<[^>]+>", "", e.get("html", ""))[:160]) for e in th if e not in new)
        out.append(f'{"REPLY NOW" if any(e.get("now") for e in new) else "reply"} in thread {key} · {ctx}' + (f" || before: {hist}" if hist else "") + " || new: " + " / ".join(_you(e) for e in new))
        for e in new:
            e["taken"] = True
        f.write_text(json.dumps(th, ensure_ascii=False, indent=1))
    return out


def read_notes(d: Path):
    out = []
    for f in sorted((d / "notes").glob("*.json"), reverse=True):
        try:
            n = json.loads(f.read_text())
        except ValueError:
            continue
        r = f.with_suffix(".reply.html")
        n["reply"] = r.read_text() if r.exists() else ""
        n["taken"] = f.with_suffix(".taken").exists()
        out.append(n)
    return out


def read_services() -> list:
    """App servers Claude registered with `parley.sh service start` (PG19): projects/<p>/services.json."""
    try:
        v = json.loads((TOPICS / "services.json").read_text())
        return [x for x in v if isinstance(x, dict) and x.get("name")] if isinstance(v, list) else []
    except (OSError, ValueError):
        return []



def _settle(d: Path, rnd=None) -> None:
    """PG25 (G59 A): an answer to a remark or chat ends the working sign; when nothing of the
    sent round is left (all remarks answered or noted, its note answered, no question note
    without a reply, no decided question still open) the next round starts."""
    (d / ".doing").unlink(missing_ok=True)
    try:
        j = json.loads((d / "discussion.json").read_text())
        n = j["round"]
        if rnd is not None and int(rnd) != n:
            return
        a = json.loads((d / "answers" / f"round-{n}.json").read_text())
    except (OSError, ValueError, KeyError, TypeError):
        return
    rf = d / "answers" / f"remarks-{n}.json"
    covered = {c for x in (json.loads(rf.read_text()) if rf.exists() else []) for c in x.get("covers", [])}
    if any(int(r.get("n", 0)) not in covered for r in a.get("remarks") or []):
        return
    if (a.get("general") or "").strip() and not (d / "answers" / f"round-{n}.reply.html").exists():
        return
    qs = {q["id"]: q for q in j.get("questions", [])}
    for qid, x in (a.get("answers") or {}).items():
        q = qs.get(qid)
        if not q or q.get("state") == "resolved":
            continue
        if x.get("decided"):
            return
        if (x.get("note") or "").strip():
            qf = d / "questions" / f"{qid}.html"
            if f'data-round="{n}"' not in (qf.read_text() if qf.exists() else ""):
                return
    with _lock(d):
        j = json.loads((d / "discussion.json").read_text())
        if j["round"] == n:
            j["round"] += 1
            _save(d, j)
            print(f"round {n} settled: next round {j['round']}")

def listening(folder: Path) -> str:
    """'wait' while a `parley.sh wait` for this topic runs (topics/<t>/.listener holds its pid),
    'busy' for 3 h after it received answers (Claude works on them), '' otherwise."""
    try:
        w = (folder / ".listener").read_text().split()
        if w[0] == "got":  # K1: the working sign comes only from .doing
            return ""
        return "wait" if "parley.sh" in Path(f"/proc/{int(w[0])}/cmdline").read_bytes().decode(errors="replace") else ""
    except (OSError, ValueError, IndexError):
        return ""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # quiet
        pass

    def send(self, code, body=b"", ctype="text/plain; charset=utf-8"):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def file(self, base: Path, rel: str):
        p = (base / rel).resolve()
        if base.resolve() not in p.parents or not p.is_file():
            return self.send(404, "not found")
        self.send(200, p.read_bytes(), TYPES.get(p.suffix, "application/octet-stream"))

    def topic(self, name):
        if not TOPIC_RE.match(name) or name == "archive":  # archived topics have no page
            return None
        d = TOPICS / name
        return d if d.is_dir() else None

    def host_ok(self):
        """Only requests addressed to this server by name (guards against DNS rebinding)."""
        if self.headers.get("Host") in HOSTS:
            return True
        self.send(403, "bad host")
        return False

    def do_GET(self):
        if not self.host_ok():
            return
        parts = self.path.split("?")[0].strip("/").split("/")
        if parts == [""] or parts == ["settings"]:  # PG4: the Settings page has its own address
            return self.file(STATIC, "page.html")
        if parts == ["api", "settings"]:
            return self.send(200, json.dumps(read_settings()), TYPES[".json"])
        if parts == ["api", "topics"]:
            out = []
            for p in topic_dirs():
                try:
                    out.append({"id": p.name, "title": json.loads((p / "discussion.json").read_text()).get("title", p.name)})
                except (OSError, ValueError):
                    out.append({"id": p.name, "title": p.name})
            return self.send(200, json.dumps(out), TYPES[".json"])
        if parts == ["api", "stamps"]:
            now = time.time()
            out, lis, doing, jobs = {}, {}, {}, {}
            for p in topic_dirs():
                last_seen[p.name] = now
                out[p.name] = stamp(p)
                lis[p.name] = listening(p)
                try:  # what Claude does now (fresh for 3 h), shown whatever the wait state
                    f = p / ".doing"
                    doing[p.name] = f.read_text().strip() if time.time() - f.stat().st_mtime < 3 * 3600 else ""
                except OSError:
                    doing[p.name] = ""
                try:  # running background jobs (round 34: shown apart from the working sign)
                    jobs[p.name] = [{"title": j["title"], "started": j["started"]} for j in json.loads((p / "jobs.json").read_text()) if j.get("state") == "running"]
                except (OSError, ValueError, KeyError, TypeError):
                    jobs[p.name] = []
            return self.send(200, json.dumps({"topics": out, "listening": lis, "doing": doing, "jobs": jobs, "services": read_services(), "tool": stamp(STATIC),
                                        "settings": SETTINGS.stat().st_mtime if SETTINGS.exists() else 0}), TYPES[".json"])
        if parts[0] == "static" and len(parts) > 1:
            return self.file(STATIC, "/".join(parts[1:]))
        if parts[0] == "api" and len(parts) == 3 and parts[1] == "seen":
            t = last_seen.get(parts[2])
            return self.send(200, json.dumps({"age": None if t is None else time.time() - t}), TYPES[".json"])
        if parts[0] == "t" and len(parts) >= 2:
            d = self.topic(parts[1])
            if d is None:
                if len(parts) == 2 or (len(parts) == 3 and parts[2] == ""):  # page of a closed/unknown topic: go to the start page
                    self.send_response(302)
                    self.send_header("Location", "/")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                return self.send(404, "no such topic")
            rest = "/".join(parts[2:])
            if rest == "":
                return self.file(STATIC, "page.html")
            if rest == "stamp":
                last_seen[parts[1]] = time.time()
                return self.send(200, json.dumps({"stamp": stamp(d), "tool": stamp(STATIC)}), TYPES[".json"])
            if rest == "notes":  # General tab: every note with Claude's answer, newest first
                return self.send(200, json.dumps(read_notes(d)), TYPES[".json"])
            if rest == "reopens":  # PG2 (G5, R3): questions the user reopened, not yet folded in
                return self.send(200, json.dumps(sorted(f.stem[7:] for f in (d / "answers").glob("reopen-*.json"))), TYPES[".json"])
            if rest == "threads":  # PG11: remark threads {key: [entries]}; "_dismissed": deleted chats
                out = {}
                try:
                    out["_dismissed"] = json.loads((d / "answers" / "dismissed.json").read_text())
                except (OSError, ValueError):
                    out["_dismissed"] = []
                for f in (d / "answers").glob("thread-*.json"):
                    try:
                        out[f.stem[7:]] = json.loads(f.read_text())
                    except ValueError:
                        pass
                return self.send(200, json.dumps(out), TYPES[".json"])
            if rest == "folds":  # PG10: fold requests still open, and remarks already folded in
                return self.send(200, json.dumps(read_folds(d)), TYPES[".json"])
            if rest == "answers":
                out = []
                for f in sorted((d / "answers").glob("round-[0-9]*.json")):
                    try:
                        a = json.loads(f.read_text())
                        r = f.with_suffix(".reply.html")  # Claude's answer to the round's note (round 35)
                        a["reply"] = r.read_text() if r.exists() else ""
                        ra = f.parent / f"remarks-{f.stem.split('-')[1]}.json"  # PG9: Claude's answers to the round's remarks
                        a["remarkAnswers"] = json.loads(ra.read_text()) if ra.exists() else []
                        out.append(a)
                    except ValueError:
                        pass
                return self.send(200, json.dumps(out), TYPES[".json"])
            return self.file(d, rest)
        self.send(404, "not found")

    def post_note(self, name):
        """General tab: a note is never locked; each one is its own file."""
        d = self.topic(name)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(n)) if 0 < n <= 200_000 else None
            text, about = str(data["text"]).strip(), data.get("about") or ["btw"]
            about = [str(a) for a in (about if isinstance(about, list) else [about])][:20]
        except (ValueError, KeyError, TypeError):
            return self.send(400, "bad request")
        if d is None or not text:
            return self.send(400, "bad request")
        (d / "notes").mkdir(exist_ok=True)
        nid = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
        tmp = d / "notes" / f"{nid}.tmp"
        tmp.write_text(json.dumps({"id": nid, "about": about, "text": text, "sent": time.strftime("%Y-%m-%d %H:%M:%S")}, ensure_ascii=False, indent=2))
        tmp.replace(d / "notes" / f"{nid}.json")
        self.send(200, json.dumps({"ok": True, "id": nid}), TYPES[".json"])

    def post_reopen(self, name):
        """PG2 (G5, R3): the page never writes discussion.json; it leaves answers/reopen-<id>.json,
        which the CLI folds in with its next write. Only for a resolved question, only while
        the current round is not sent (a sent round has nobody to read it)."""
        d = self.topic(name)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(n)) if 0 < n <= 10_000 else None
            qid, undo = str(data["id"]), bool(data.get("undo"))
            j = json.loads((d / "discussion.json").read_text())
        except (ValueError, KeyError, TypeError, OSError, AttributeError):
            return self.send(400, "bad request")
        if not re.match(r"^[A-Za-z0-9-]{1,32}$", qid):
            return self.send(400, "bad id")
        f = d / "answers" / f"reopen-{qid}.json"
        if (d / "answers" / f"round-{j['round']}.json").exists():
            return self.send(409, "round already sent")
        if undo:
            f.unlink(missing_ok=True)
            return self.send(200, json.dumps({"ok": True}), TYPES[".json"])
        if not any(q["id"] == qid and q.get("state") == "resolved" for q in j["questions"]):
            return self.send(400, "not a resolved question")
        (d / "answers").mkdir(exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps({"id": qid, "round": j["round"], "at": time.strftime("%Y-%m-%d %H:%M:%S")}))
        tmp.replace(f)
        self.send(200, json.dumps({"ok": True}), TYPES[".json"])

    def post_fold(self, name):
        """PG10 (G18): fold a remark into the text. {round, n, now, undo} for a sent remark
        (answers/fold-<round>-<n>.json); {now: true, remark: {scope, quote, text}} for a draft folded
        in at once (answers/fold-now<ms>.json). `now` requests wake the listener of the tab."""
        d = self.topic(name)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(n)) if 0 < n <= 20_000 else None
            if not isinstance(data, dict):
                raise ValueError
        except (ValueError, TypeError):
            return self.send(400, "bad request")
        if d is None:
            return self.send(404, "no topic")
        (d / "answers").mkdir(exist_ok=True)
        now = bool(data.get("now"))
        if isinstance(data.get("remark"), dict):
            r = data["remark"]
            rem = {k: str(r.get(k, ""))[:4000] for k in ("scope", "quote", "text")}
            rem["mode"] = r.get("mode") if r.get("mode") in ("answer", "note") else "fold"  # ⚡ Answer now / Send now (PG14) / Change the text now
            key = f"now{int(time.time() * 1000)}"
            body = {"key": key, "now": True, "remark": rem, "at": time.strftime("%Y-%m-%d %H:%M:%S")}
        elif re.match(r"^now\d+$", str(data.get("key", ""))):  # PG11: fold the thread of a remark sent "now"
            key = data["key"]
            if data.get("undo"):
                f = d / "answers" / f"fold-{key}.json"
                if f.with_suffix(".taken").exists():
                    return self.send(409, "Claude has it already")
                f.unlink(missing_ok=True)
                return self.send(200, json.dumps({"ok": True}), TYPES[".json"])
            body = {"key": key, "now": now, "again": True, "at": time.strftime("%Y-%m-%d %H:%M:%S")}
        else:
            try:
                if "key" in data:
                    rnd, num = (int(x) for x in str(data["key"]).split("-"))
                else:
                    rnd, num = int(data["round"]), int(data["n"])
            except (KeyError, ValueError, TypeError):
                return self.send(400, "round and n needed")
            key = f"{rnd}-{num}"
            if data.get("undo"):
                f = d / "answers" / f"fold-{key}.json"
                if f.with_suffix(".taken").exists():
                    return self.send(409, "Claude has it already")
                f.unlink(missing_ok=True)
                return self.send(200, json.dumps({"ok": True}), TYPES[".json"])
            body = {"key": key, "round": rnd, "n": num, "now": now, "at": time.strftime("%Y-%m-%d %H:%M:%S")}
        f = d / "answers" / f"fold-{key}.json"
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(body, ensure_ascii=False))
        tmp.replace(f)
        self.send(200, json.dumps({"ok": True, "key": key}), TYPES[".json"])

    def post_reply(self, name):
        """PG11 (G20): a reply in a remark thread. {key, text, now}: appended to answers/thread-<key>.json;
        `now` wakes the listener (newfolds), otherwise the next `wait` prints it."""
        d = self.topic(name)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(n)) if 0 < n <= 20_000 else None
            key, text = str(data["key"]), str(data["text"]).strip()[:4000]
        except (ValueError, KeyError, TypeError):
            return self.send(400, "bad request")
        if d is not None and data.get("delete") and re.match(THREAD_KEY, key):  # PG11: delete a chat
            (d / "answers" / f"thread-{key}.json").unlink(missing_ok=True)
            df = d / "answers" / "dismissed.json"
            ds = json.loads(df.read_text()) if df.exists() else []
            if key not in ds:
                ds.append(key)
            df.write_text(json.dumps(ds))
            return self.send(200, json.dumps({"ok": True}), TYPES[".json"])
        if d is None or not re.match(THREAD_KEY, key) or not text:
            return self.send(400, "bad key or empty")
        (d / "answers").mkdir(exist_ok=True)
        f = d / "answers" / f"thread-{key}.json"
        th = json.loads(f.read_text()) if f.exists() else []
        # fold: sent with a fold request, so the fold prints it as part of the chat (not again as a reply)
        e = {"who": "you", "text": text, "at": time.strftime("%Y-%m-%d %H:%M:%S"), "now": bool(data.get("now")), "taken": bool(data.get("fold"))}
        th.append(e)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(th, ensure_ascii=False, indent=1))
        tmp.replace(f)
        self.send(200, json.dumps({"ok": True}), TYPES[".json"])

    def do_POST(self):
        # Only the page itself may send: another web page in any browser could otherwise
        # post "answers" that the waiting Claude session would take for the user's words.
        if not self.host_ok():
            return
        if self.headers.get("Origin") not in ORIGINS or not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self.send(403, "forbidden origin")
        parts = self.path.strip("/").split("/")
        if len(parts) == 3 and parts[0] == "t" and parts[2] == "notes":
            return self.post_note(parts[1])
        if parts == ["api", "settings"]:  # PG4: known keys only, checked types
            try:
                n = int(self.headers.get("Content-Length", "0"))
                data = json.loads(self.rfile.read(n)) if 0 < n <= 10_000 else None
                if not isinstance(data, dict):
                    raise ValueError("not an object")
                return self.send(200, json.dumps(write_settings(data)), TYPES[".json"])
            except (ValueError, TypeError) as e:
                return self.send(400, str(e))
        if len(parts) == 3 and parts[0] == "t" and parts[2] == "reopen":
            return self.post_reopen(parts[1])
        if len(parts) == 3 and parts[0] == "t" and parts[2] == "fold":
            return self.post_fold(parts[1])
        if len(parts) == 3 and parts[0] == "t" and parts[2] == "reply":
            return self.post_reply(parts[1])
        if parts == ["t", "work", "stop"]:  # K3: stop the Work run after the current phase
            (TOPICS / "work" / "stop-requested").write_text(time.strftime("%Y-%m-%d %H:%M:%S"))
            return self.send(200, json.dumps({"ok": True}), TYPES[".json"])
        if len(parts) != 3 or parts[0] != "t" or parts[2] != "answers":
            return self.send(404, "not found")
        d = self.topic(parts[1])
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            n = 0
        if d is None or n <= 0 or n > 1_000_000:
            return self.send(400, "bad request")
        try:
            data = json.loads(self.rfile.read(n))
            rnd = int(data["round"])
        except (ValueError, KeyError, TypeError):
            return self.send(400, "bad json")
        try:
            current = int(json.loads((d / "discussion.json").read_text())["round"])
        except (OSError, ValueError, KeyError, TypeError):
            current = None
        target = d / "answers" / f"round-{rnd}.json"
        if rnd != current or target.exists():   # stale page or second send: never overwrite answers
            return self.send(409, "round already sent or not current")
        data["sent"] = time.strftime("%Y-%m-%d %H:%M:%S")
        (d / "answers").mkdir(exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
        tmp.replace(target)  # atomic: a waiting reader never sees half a file
        self.send(200, json.dumps({"ok": True, "file": str(target.relative_to(ROOT))}), TYPES[".json"])


# ---- small commands for Claude (parley.sh status|compact|resolve|reply|round|check) ----

_folded = []  # reopen files applied by _load; deleted by _save once discussion.json holds them


def _load(t):
    d = TOPICS / t
    if t == "archive" or not TOPIC_RE.match(t) or not (d / "discussion.json").is_file():
        sys.exit(f"parley: no topic '{t}'" + (" (archived topics: parley.sh reopen <t>)" if t == "archive" else ""))
    j = json.loads((d / "discussion.json").read_text())
    for f in sorted((d / "answers").glob("reopen-*.json")):  # PG2 (G5, R3): questions the user reopened
        try:
            r = json.loads(f.read_text())
        except ValueError:
            continue
        q = next((q for q in j["questions"] if q["id"] == r.get("id") and q.get("state") == "resolved"), None)
        if q:  # nothing is deleted: the old decision moves into the reopened list
            q["state"] = "open"
            q.setdefault("reopened", []).append({"round": r.get("round"), "decision": q.pop("decision", None), "spec": q.pop("spec", None)})
        _folded.append(f)
    return d, j


def _write(f: Path, text: str):
    """Atomic write with a unique tmp name (two background jobs may write at once)."""
    tmp = f.with_name(f"{f.name}.{os.getpid()}.tmp")
    tmp.write_text(text)
    tmp.replace(f)


class _lock:
    """Serialises read-modify-write of one topic's files (jobs.json, discussion.json)."""
    def __init__(self, d): self.f = open(d / ".lock", "w")
    def __enter__(self): fcntl.flock(self.f, fcntl.LOCK_EX); return self
    def __exit__(self, *a): fcntl.flock(self.f, fcntl.LOCK_UN); self.f.close()


def _save(d, j):
    _write(d / "discussion.json", json.dumps(j, indent=2, ensure_ascii=False) + "\n")
    for f in _folded:
        if f.parent.parent == d:
            f.unlink(missing_ok=True)


def compact(t, f, take=False):
    """Answers of one round in a few lines: `D1 = A (Do now) · note: …`."""
    td, j = _load(t)
    qs = {q["id"]: q for q in j["questions"]}
    a = json.loads(Path(f).read_text())
    out = [f"{t} round {a.get('round')} sent {a.get('sent')}"]
    for qid, x in a.get("answers", {}).items():
        o = next((o for o in qs.get(qid, {}).get("options", []) if o["v"] == x.get("choice")), None)
        c = x.get("choice") or "no choice"
        dec = "" if not x.get("choice") or "decided" not in x else (" · DECIDED" if x["decided"] else " · NOT decided (keep open)")
        extra = (" · REOPENED by you" if x.get("reopened") else "") + (f" · unchanged since round {x['unchanged']}" if x.get("unchanged") else "")
        out.append(f"{qid.upper()} = {c}" + (f" ({o['label']})" if o else "") + dec + extra + (f" · note: {x['note']}" if x.get("note") else ""))
    if a.get("start"):
        out.append("START phases: " + ", ".join(a["start"]))
    if a.get("commit"):
        out.append("COMMIT phases: " + ", ".join(a["commit"]))
    if a.get("push"):  # PG17 (G39 A): push ticks; Claude pushes, then `phase <id> pushed`
        out.append("PUSH phases: " + ", ".join(a["push"]))
    if a.get("general"):
        out.append("general: " + a["general"])
    for r in a.get("remarks") or []:  # PG9 (G15): remarks on selected sentences
        sc, k = r.get("scope", ""), f'{a.get("round")}-{r.get("n")}'
        mode = {"fold": " [fold into the text]", "note": " [just so you know: no answer, mark with remark-noted]"}.get(r.get("mode"), "")
        lab = _label(td, k)
        out.append(f'remark {r.get("n")}{mode} · ' + (f"label {lab} · " if lab != str(r.get("n")) else "") + f'{_where(td, sc, r.get("quote", ""))} >>> {_q(r)} // {r.get("text", "")}'
                   + (_rewrite_hint(td, sc, r.get("quote", ""), k) if r.get("mode") == "fold" else ""))
    if take:  # PG11: replies in remark threads kept for this Send
        out += _thread_lines(td, False)
    if take:  # PG10: remarks of earlier rounds the user asked to fold in later (only `wait` takes them)
        for f in sorted((td / "answers").glob("fold-*.json")):
            try:
                x = json.loads(f.read_text())
            except ValueError:
                continue
            if not x.get("now") and not f.with_suffix(".taken").exists():
                out.append(_fold_line(td, x))
                f.with_suffix(".taken").write_text("")
    return "\n".join(out)


def _q(r):  # a remark's quote; PG14 (G26 A): an empty quote = a remark about the whole section
    return f'"{r["quote"]}"' if r.get("quote") else "(whole section)"


CHECK_LEVELS = ("L1", "L2", "L3", "L4")  # impl-speed S1: L2 fast gate, L3 full gate, L4 release gate
CP_STATES = ("planned", "running", "green", "red")


def _find(items, key, what):
    for x in items:
        if x["id"] == key:
            return x
    sys.exit(f"parley: no {what} '{key}'")


def _phase_state(ph, s):
    """PG15 (G34 A): set a phase's state and record real time: the clock runs only while `running`."""
    now, old = time.time(), ph.get("state")
    if old == "running" and s != "running":
        if "run_since" in ph:
            ph["real_s"] = round(ph.get("real_s", 0) + now - ph.pop("run_since"))
    if s == "running" and "run_since" not in ph:
        if old == "running":  # was running before PG15 measured: real time is only a lower bound
            ph["real_partial"] = True
        ph["run_since"] = now
        ph.setdefault("started_at", now)
    if s == "done":
        ph["done_at"] = now
    if s in ("planned", "approved", "queued"):
        ph.pop("by_claude", None)
    if s != "waiting":
        ph.pop("wait", None)
    ph["state"] = s


def cli(cmd, args):
    if cmd == "compact":
        print(compact(args[0], args[1], take="--take" in args))
    elif cmd == "status" and not args:  # all topics: the first command of a new session
        for p in topic_dirs():
            try:
                cli("status", [p.name])
            except (SystemExit, OSError, ValueError, KeyError) as e:
                print(f"{p.name}: unreadable ({e})")
            print()
    elif cmd == "status":
        d, j = _load(args[0])
        print(f"{args[0]}: {j.get('title')} · round {j['round']} · " +
              ("sent" if (d / "answers" / f"round-{j['round']}.json").exists() else "not sent yet") +
              (" · a session is listening" if listening(d) else " · nobody listening"))
        if j.get("next"):
            print("next: " + j["next"])
        if j.get("kind") == "general":
            for n in reversed(read_notes(d)):
                if not n["reply"]:
                    print(f"  note {n['id']} ({'taken' if n['taken'] else 'new'}) about {n['about']}: {n['text'][:100]}")
        if j.get("kind") == "work":
            for p in j.get("phases", []):
                if p.get("state") != "done":
                    st = p.get("steps", [])
                    w = f" ({p['wait'].get('reason')})" if p.get("wait") else ""
                    print(f"  {p['id']}: {p.get('state')}{w} {sum(s['done'] for s in st)}/{len(st)} · {p['title']}")
            for c in j.get("checkpoints", []):
                if c.get("state") != "green":
                    print(f"  check point {c['id']}: {c.get('state')} · {c.get('level')} after {' + '.join(c.get('after', []))}" + (f" · {c['result']}" if c.get("result") else ""))
        for q in j["questions"]:
            if q.get("state") != "resolved":
                print(f"  open {q['id'].upper()}: {q['title']}" + (f" (depends on {q['follows'].upper()})" if q.get("follows") else "") + (" (reopened by you)" if q.get("reopened") else ""))
        last = sorted((d / "answers").glob("round-[0-9]*.json"), key=lambda p: int(p.stem.split("-")[1]))
        if last:
            print("latest answers:\n" + compact(args[0], last[-1]))
    elif cmd == "resolve":  # <t> <id[,id…]> <decision> [spec]
        d, j = _load(args[0])
        for extra in args[1].split(",")[1:]:
            _find(j["questions"], extra, "question").update(state="resolved", decision=args[2], **({"spec": args[3]} if len(args) > 3 else {}))
        q = _find(j["questions"], args[1].split(",")[0], "question")
        q.update(state="resolved", decision=args[2])
        if len(args) > 3:
            q["spec"] = args[3]
        _save(d, j)
    elif cmd == "reply":  # <t> <id> <round> <html>
        f = TOPICS / args[0] / "questions" / f"{args[1]}.html"
        with f.open("a") as h:
            h.write(f'<div class="reply" data-round="{int(args[2])}"><b>Answer to your note (round {args[2]})</b>{args[3]}</div>')
    elif cmd == "round":
        d, j = _load(args[0])
        j["round"] += 1
        _save(d, j)
        (d / ".doing").unlink(missing_ok=True)  # K1: the working sign ends with the next round
        print(j["round"])
    elif cmd == "newnotes":  # <t>: print notes not yet taken, mark them taken; exit 1 if none
        d = TOPICS / args[0]
        new = [n for n in reversed(read_notes(d)) if not n["taken"]]
        for n in new:
            (d / "notes" / f"{n['id']}.taken").write_text("")
            ab = n["about"] if isinstance(n["about"], list) else [n["about"]]
            print(f"note {n['id']} · about: {', '.join(ab)}\n{n['text']}\n")
        # PG20 (G47 A): replies in the chats under answered General notes; every reply sent there wakes
        # this wait (General has no rounds: "With next Send" goes with the next note)
        got = []
        for f in sorted((d / "answers").glob("fold-*.json")):  # PG22 (G50 C): remarks on General answers go "now" only
            try:
                x = json.loads(f.read_text())
            except ValueError:
                continue
            if not f.with_suffix(".taken").exists():
                got.append(_fold_line(d, {**x, "now": True}))
                f.with_suffix(".taken").write_text("")
        got += _thread_lines(d, None)
        if got:
            print(f'{args[0]}: remarks and chat replies (answer with parley.sh thread-answer / remark-fold / remark-noted {args[0]} <key> …)')
            print("\n".join(got))
        sys.exit(0 if new or got else 1)
    elif cmd == "answer":  # <t> <note id> <html>: Claude's answer under a note
        (TOPICS / args[0] / "notes" / f"{args[1]}.reply.html").write_text(args[2])
        if args[0] == "general":  # PG7 (G13): an answer in General rings by itself
            try:
                ab = json.loads((TOPICS / "general" / "notes" / f"{args[1]}.json").read_text()).get("about") or ["btw"]
            except (OSError, ValueError):
                ab = ["btw"]
            ab = ab if isinstance(ab, list) else [ab]
            what = "a side note" if ab == ["btw"] else ", ".join(TITLE_OF(a) for a in ab)
            # PG14 (G25 A): no ring of its own; Claude's end-of-turn herald rings instead, and a
            # quiet end of turn rings this text (see "herald")
            _write(ROOT / ".herald-answer", f"{time.time()} Claude is ready - General: Claude answered your note about {what}.\n")
            print("herald: General answer noted; it rings with the end-of-turn herald")
    elif cmd == "doing":  # <t> <text>: what Claude is doing now; "" clears it
        f = TOPICS / args[0] / ".doing"
        f.write_text(args[1]) if args[1].strip() else f.unlink(missing_ok=True)
    elif cmd == "phase":  # work topic: <id> state <s> [current] | current | step | steps | check | report | waiting | started-by-claude | findings | commit-rule | commits | committed | pushed | show
        d = TOPICS / "work"
        with _lock(d):  # PG15: phases are written by several agents at once
            d, j = _load("work")
            ph = _find(j["phases"], args[0], "phase")
            what = args[1] if len(args) > 1 else "show"
            if what == "state":
                _phase_state(ph, args[2])
                if len(args) > 3 and args[3] != "--by-claude":
                    ph["current"] = args[3]
                if "--by-claude" in args[3:]:
                    ph["by_claude"] = True
            elif what == "started-by-claude":  # PG15 (G31 A): Claude started it on the user's word in the chat
                _phase_state(ph, "running")
                ph["by_claude"] = True
                if len(args) > 2:
                    ph["current"] = args[2]
            elif what == "waiting":  # PG15 (G32 A): <reason> [<topic> [<question id>]]
                if len(args) < 3 or not args[2].strip():
                    sys.exit('parley: phase <id> waiting "<reason>" [<topic> [<question id>]]')
                if len(args) > 3 and not (TOPICS / args[3] / "discussion.json").is_file():
                    sys.exit(f"parley: no topic '{args[3]}'")
                q = None
                if len(args) > 4:  # the question's id as the topic spells it (the page links to it)
                    qs = json.loads((TOPICS / args[3] / "discussion.json").read_text()).get("questions", [])
                    q = next((x["id"] for x in qs if x["id"].lower() == args[4].lower()), None)
                    if q is None:
                        sys.exit(f"parley: no question '{args[4]}' in {args[3]}")
                _phase_state(ph, "waiting")
                ph["wait"] = {"reason": args[2], **({"topic": args[3]} if len(args) > 3 else {}), **({"q": q} if q else {})}
            elif what == "current":
                ph["current"] = args[2]
            elif what == "step":
                st = ph.get("steps") or []
                if not 1 <= int(args[2]) <= len(st):
                    sys.exit(f"parley: {args[0]} has {len(st)} steps")
                st[int(args[2]) - 1]["done"] = True
            elif what == "show":
                print(json.dumps(ph, indent=1, ensure_ascii=False))
                return
            elif what == "steps":  # replace the checklist: remaining args are the step texts
                ph["steps"] = [{"t": t, "done": False} for t in args[2:]]
            elif what == "check":
                ph.setdefault("checks", {})[args[2]] = args[3]
            elif what == "committed":
                ph["committed"] = True
            elif what == "pushed":  # PG17 (G39 A): after a push the user asked for (implies committed)
                ph["pushed"] = True
                ph["committed"] = True
            elif what == "commits":  # PG15 (G35 A): "<repo> <hash>" … (replaces the list; marks committed)
                cs = [a.split(None, 1) for a in args[2:]]
                if not cs or any(len(c) != 2 for c in cs):
                    sys.exit('parley: phase <id> commits "<repo> <hash>" ["<repo> <hash>" …]')
                ph["commits"] = [{"repo": r, "hash": h.strip()} for r, h in cs]
                ph["committed"] = True
            elif what == "commit-rule":  # PG15 (G35 A): self = commits itself (approved plan) | tick = on the user's tick
                if len(args) < 3 or args[2] not in ("self", "tick"):
                    sys.exit("parley: phase <id> commit-rule self|tick")
                ph["commit_rule"] = args[2]
            elif what == "findings":  # PG15 (G33 A): <file.md>: its text is shown inside the phase (run again to refresh)
                f = Path(args[2]).expanduser()
                if not f.is_file():
                    sys.exit(f"parley: no file {f}")
                ph["findings"] = f.read_text()
                ph["findings_file"] = f.name
            elif what == "report":
                ph["report"] = args[2]
            elif what == "level":  # impl-speed S1: the phase's minimum check level (L1..L4; "-" removes it)
                if len(args) < 3 or args[2] not in CHECK_LEVELS + ("-",):
                    sys.exit("parley: phase <id> level L1|L2|L3|L4|-")
                if args[2] == "-":
                    ph.pop("check_level", None)
                else:
                    ph["check_level"] = args[2]
            else:
                sys.exit(f"parley: unknown phase command '{what}'")
            _save(d, j)
    elif cmd == "phase-select":  # PG15 (G31 A): <id> [<id> …]: tick phases in the user's Work tab (the page merges them once)
        if not args:
            sys.exit("parley: phase-select <id> [<id> …]")
        d = TOPICS / "work"
        with _lock(d):
            d, j = _load("work")
            by = {p["id"]: p for p in j["phases"]}
            ids, bad = [], []
            def add(x, asked):
                p = by.get(x)
                if p is None:
                    sys.exit(f"parley: no phase '{x}'")
                if x in ids or (not asked and p.get("state") in ("done", "running", "queued", "waiting", "needs")):
                    return  # a prerequisite that is done or already under way needs no tick
                if p.get("state") not in ("approved", "failed"):
                    bad.append(f"{x} ({p.get('state')})")
                    return
                for dep in p.get("deps") or []:
                    if dep in by:
                        add(dep, False)
                ids.append(x)
            for a in args:
                add(a, True)
            if bad:
                sys.exit("parley: cannot tick (plan not approved, running or done): " + ", ".join(bad))
            order = [p["id"] for p in j["phases"]]
            j["select"] = {"n": time.time(), "ids": sorted(ids, key=order.index)}
            _save(d, j)
        print("ticked in the Work tab: " + ", ".join(j["select"]["ids"]))
    elif cmd == "checkpoint":  # impl-speed S1: one gate run after a group of phases; work/discussion.json "checkpoints"
        # <id> add <topic> <level> "<after ids comma>" "<why>" | state planned|running|green|red ["<result>"] | remove | show
        if len(args) < 2:
            sys.exit('parley: checkpoint <id> add <topic> <level> "<after ids>" "<why>" | state planned|running|green|red ["<result>"] | remove | show')
        d = TOPICS / "work"
        with _lock(d):
            d, j = _load("work")
            cps = j.setdefault("checkpoints", [])
            cp = next((c for c in cps if c["id"] == args[0]), None)
            what = args[1]
            if what == "add":  # also updates an existing check point (state and result stay)
                if len(args) < 6:
                    sys.exit('parley: checkpoint <id> add <topic> <level> "<after ids comma>" "<why>"')
                if args[3] not in CHECK_LEVELS:
                    sys.exit("parley: level must be one of " + "|".join(CHECK_LEVELS))
                by = {p["id"]: p for p in j.get("phases", [])}
                after = [a.strip() for a in args[4].replace("+", ",").split(",") if a.strip()]
                bad = [a for a in after if a not in by]
                if not after or bad:
                    sys.exit("parley: no phase " + ", ".join(bad) if bad else "parley: name the phases it checks")
                if cp is None:
                    cp = {"id": args[0], "state": "planned"}
                    cps.append(cp)
                cp.update(kind="checkpoint", topic=args[2], level=args[3], after=after, why=args[5])
                low = [a for a in after if by[a].get("check_level", "L1") > args[3]]
                if low:  # the group's highest level rules (S1); warn, do not refuse
                    print(f"parley: note: {', '.join(low)} ask{'s' if len(low) == 1 else ''} for a higher level than {args[3]}; the group's highest level should rule")
            elif cp is None:
                sys.exit(f"parley: no checkpoint '{args[0]}'")
            elif what == "state":
                if len(args) < 3 or args[2] not in CP_STATES:
                    sys.exit("parley: checkpoint <id> state " + "|".join(CP_STATES) + ' ["<result>"]')
                cp["state"] = args[2]
                if len(args) > 3:
                    cp["result"] = args[3]
                elif args[2] in ("planned", "running"):
                    cp.pop("result", None)  # a new run: the old result no longer holds
                cp["at"] = time.time()
            elif what == "remove":
                cps.remove(cp)
            elif what == "show":
                print(json.dumps(cp, indent=1, ensure_ascii=False))
                return
            else:
                sys.exit(f"parley: unknown checkpoint command '{what}'")
            _save(d, j)
    elif cmd == "gate-report":  # impl-speed r9: the gate reports its own check-point state (README "Gate hook")
        # <checkpoint id> start "<what runs>" | end <exit code> "<summary>"; never fails the caller: problems go to stderr, exit 0
        try:
            if len(args) < 2 or args[1] not in ("start", "end") or (args[1] == "end" and len(args) < 3):
                raise ValueError('gate-report <checkpoint id> start ["<what runs>"] | end <exit code> ["<summary>"]')
            d = TOPICS / "work"
            with _lock(d):
                d, j = _load("work")
                cp = next((c for c in j.get("checkpoints", []) if c["id"] == args[0]), None)
                if cp is None:
                    raise ValueError(f"no checkpoint '{args[0]}' (nothing recorded)")
                now = time.time()
                if args[1] == "start":
                    cp.update(state="running", at=now, gate_start=now)
                    cp.pop("result", None)
                    if len(args) > 2:
                        cp["gate_run"] = args[2]
                else:
                    rc = int(args[2])
                    mins = (now - cp["gate_start"]) / 60 if cp.get("gate_start") else None
                    summary = args[3] if len(args) > 3 else ""
                    took = f" ({mins:.0f} min)" if mins is not None else ""
                    cp.update(state="green" if rc == 0 else "red", at=now,
                              result=(summary or ("gate green" if rc == 0 else f"gate red (exit {rc})")) + took + " · reported by the gate")
                _save(d, j)
            print(f"parley: check point {args[0]}: {cp['state']}")
        except Exception as e:  # the gate must never turn red because of parley
            print(f"parley: gate-report ignored: {e}", file=sys.stderr)
    elif cmd == "uml":  # <t> <id>: render blocks/<id>.puml to blocks/<id>.svg (PlantUML jar of the docs repo)
        import subprocess
        src = TOPICS / args[0] / "blocks" / f"{args[1]}.puml"
        jar = Path(os.environ.get("PARLEY_PLANTUML", ROOT / "tools" / "plantuml.jar"))
        r = subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(jar), "-tsvg", "-charset", "UTF-8", str(src)], capture_output=True, text=True)
        if r.returncode:
            sys.exit("parley: plantuml failed\n" + r.stdout + r.stderr)
        print(src.with_suffix(".svg"))
    elif cmd == "stopped":  # work: exit 0 (and clear) if the user asked to stop after this phase
        f = TOPICS / "work" / "stop-requested"
        if f.exists():
            f.unlink()
            print("stop requested")
            sys.exit(0)
        sys.exit(1)
    elif cmd == "ask":  # <t> <id> <disc|-> <title> A="label|desc" B*="…" (* = recommended)
        d, j = _load(args[0])
        opts, follows, rest = [], None, list(args[4:])
        if "--follows" in rest:  # PG8 (G14): the question depends on another; built-in last option
            i = rest.index("--follows")
            follows = rest[i + 1]
            del rest[i:i + 2]
        for a in rest:
            k, _, v = a.partition("=")
            lab, _, desc = v.partition("|")
            o = {"v": k.rstrip("*"), "label": lab}
            if desc:
                o["desc"] = desc
            if k.endswith("*"):
                o["rec"] = True
            opts.append(o)
        if follows:
            opts.append(_follow_opt(follows))
        if re.match(r"^(n|gn|c)-", args[1]):  # PG22: these prefixes name note answers and chats (remark scopes)
            sys.exit(f"parley: question ids must not start with n-, gn- or c- ({args[1]})")
        q = {"id": args[1], "title": args[3], "state": "open", "options": opts}
        if follows:
            q["follows"] = follows
        if args[2] != "-":
            q["disc"] = args[2]
        j["questions"] = [x for x in j["questions"] if x["id"] != args[1]]
        j["questions"].insert(sum(1 for x in j["questions"] if x.get("state") != "resolved"), q)
        _save(d, j)
    elif cmd == "follows":  # <t> <id> <other>|-: the question depends on <other> (PG8); "-" removes it
        d, j = _load(args[0])
        q = _find(j["questions"], args[1], "question")
        q["options"] = [o for o in q.get("options", []) if not o.get("follows")]
        if args[2] == "-":
            q.pop("follows", None)
        else:
            q["follows"] = args[2]
            q["options"].append(_follow_opt(args[2]))
        _save(d, j)
    elif cmd == "newfolds":  # <t>: print "fold now" requests nobody took yet, mark them taken (exit 1: none)
        d, _ = _load(args[0])
        got = []
        for f in sorted((d / "answers").glob("fold-*.json")):
            try:
                x = json.loads(f.read_text())
            except ValueError:
                continue
            if x.get("now") and not f.with_suffix(".taken").exists():
                got.append(_fold_line(d, x))
                f.with_suffix(".taken").write_text("")
        got += _thread_lines(d, True)
        if got:
            print(f"{args[0]}: remark(s) to fold in, or chat replies (remarks, notes) to answer now (the round stays open; wait again for the same round)")
            print("\n".join(got))
        sys.exit(0 if got else 1)
    elif cmd == "remark-fold":  # <t> <key> "<what changed>": the remark is folded in (PG10: G18)
        d, _ = _load(args[0])
        r = _remark_of(d, args[1])
        rnd, _, num = args[1].partition("-")
        fj = d / "answers" / "folds.json"
        done = json.loads(fj.read_text()) if fj.exists() else []
        prev = next((x for x in done if x["key"] == args[1]), None)
        try:  # PG22: the request decides: ANSWER NOW keeps the remark's mode; a change from a chat ("again") is a text change
            fx = json.loads((d / "answers" / f"fold-{args[1]}.json").read_text())
        except (OSError, ValueError):
            fx = {}
        mode = (fx["remark"].get("mode", "fold") if fx.get("remark") else "fold" if fx else
                prev.get("mode", "fold") if prev else r.get("mode", "fold"))
        e = {"key": args[1], "round": int(rnd) if rnd.isdigit() else None, "n": int(num) if num.isdigit() else None,
             "scope": r.get("scope", ""), "quote": r.get("quote", ""), "text": r.get("text", ""),
             "what": args[2], "mode": mode, "at": time.strftime("%Y-%m-%d %H:%M:%S")}
        if prev and mode == "fold":  # PG22: an answer given before stays (the box still shows it)
            if prev.get("mode") == "answer" or prev.get("answer"):
                e["answer"] = prev.get("answer") or prev.get("what", "")
            e["asked"] = prev.get("asked") or prev.get("mode")
        done = [x for x in done if x["key"] != args[1]] + [e]
        _write(fj, json.dumps(done, ensure_ascii=False, indent=1))
        for suf in (".json", ".taken"):
            (d / "answers" / f"fold-{args[1]}{suf}").unlink(missing_ok=True)
        print(f'remark {args[1]} folded in; mark the rewritten passage with <span class="folded" data-fold="{args[1]}">…</span>')
        _settle(d, rnd if rnd.isdigit() else -1)  # PG25 (G59 A); also ends the sign set by the wait
    elif cmd == "thread-answer":  # <t> <key> <html>: Claude's entry in a remark thread (PG11: G20)
        d, _ = _load(args[0])
        if not re.match(THREAD_KEY, args[1]):
            sys.exit(f"parley: bad thread key '{args[1]}' (<round>-<n>, now…, note-<round>, gnote-<note id>)")
        (d / "answers").mkdir(exist_ok=True)
        f = d / "answers" / f"thread-{args[1]}.json"
        th = json.loads(f.read_text()) if f.exists() else []
        th.append({"who": "claude", "html": args[2], "at": time.strftime("%Y-%m-%d %H:%M:%S")})
        _write(f, json.dumps(th, ensure_ascii=False, indent=1))
        _settle(d, args[1].split("-")[0] if re.match(r"^\d+-\d+$", args[1]) else -1)  # PG25 (G59 A)
    elif cmd == "rewrite":  # <t> <target> "<html>": PG22 (G50 C): rewrite a note answer or a chat reply, no ring
        if len(args) != 3:
            sys.exit('parley: rewrite <t> n-<round> | gn-<note id> | <chat key>:answer | <chat key>:<entry> "<html>"')
        d, _ = _load(args[0])
        tg, html = args[1], args[2]
        if tg.startswith("n-"):
            f = d / "answers" / f"round-{int(tg[2:])}.reply.html"
            if not f.exists():
                sys.exit(f"parley: round {tg[2:]} of {args[0]} has no answer to rewrite")
            _write(f, html)
        elif tg.startswith("gn-"):
            f = d / "notes" / f"{tg[3:]}.reply.html"
            if not re.match(r"^\d{8}-\d{6}-\d{3}$", tg[3:]) or not f.exists():
                sys.exit(f"parley: no answered note {tg[3:]} in {args[0]}")
            _write(f, html)
        else:
            k, _, which = tg.rpartition(":")
            if not re.match(THREAD_KEY, k):
                sys.exit(f"parley: bad chat key '{k}'")
            if which == "answer" and re.match(r"^\d+-\d+$", k):
                rnd, n = (int(x) for x in k.split("-"))
                f = d / "answers" / f"remarks-{rnd}.json"
                ra = json.loads(f.read_text()) if f.exists() else []
                x = next((x for x in ra if n in x.get("covers", [])), None)
                if not x:
                    sys.exit(f"parley: remark {k} has no answer")
                x["html"] = html
                _write(f, json.dumps(ra, ensure_ascii=False, indent=1))
            elif which == "answer" and k.startswith("now"):
                fj = d / "answers" / "folds.json"
                done = json.loads(fj.read_text()) if fj.exists() else []
                x = next((x for x in done if x["key"] == k), None)
                if not x or not (x.get("answer") or x.get("mode") == "answer"):
                    sys.exit(f"parley: remark {k} has no answer")
                x["answer" if x.get("answer") else "what"] = html
                _write(fj, json.dumps(done, ensure_ascii=False, indent=1))
            elif which.isdigit():
                f = d / "answers" / f"thread-{k}.json"
                th = json.loads(f.read_text()) if f.exists() else []
                if int(which) >= len(th) or th[int(which)].get("who") != "claude":
                    sys.exit(f"parley: entry {which} of chat {k} is not one of your replies")
                th[int(which)]["html"] = html
                _write(f, json.dumps(th, ensure_ascii=False, indent=1))
            else:
                sys.exit(f"parley: bad target '{tg}'")
        print(f"rewrote {tg}")
    elif cmd == "remark-answer":  # <t> <round> <n[,m,…]> <html>: one answer for one or more remarks (PG9: G17)
        d, _ = _load(args[0])
        f = d / "answers" / f"remarks-{int(args[1])}.json"  # not round-*.json: that pattern means round files
        covers = [int(x) for x in args[2].split(",") if x.strip()]
        cur = json.loads(f.read_text()) if f.exists() else []
        cur = [x for x in cur if not set(x["covers"]) & set(covers)] + [{"covers": covers, "html": args[3]}]
        _write(f, json.dumps(cur, ensure_ascii=False, indent=1))
        _settle(d, args[1])  # PG25 (G59 A)
    elif cmd == "remark-noted" and len(args) == 2:  # <t> <now-key>: a remark sent "⚡ Send now" (PG14)
        d, _ = _load(args[0])
        r = _remark_of(d, args[1])
        fj = d / "answers" / "folds.json"
        done = json.loads(fj.read_text()) if fj.exists() else []
        done = [x for x in done if x["key"] != args[1]] + [{
            "key": args[1], "round": None, "n": None, "scope": r.get("scope", ""), "quote": r.get("quote", ""),
            "text": r.get("text", ""), "what": "noted", "mode": "note", "at": time.strftime("%Y-%m-%d %H:%M:%S")}]
        _write(fj, json.dumps(done, ensure_ascii=False, indent=1))
        for suf in (".json", ".taken"):
            (d / "answers" / f"fold-{args[1]}{suf}").unlink(missing_ok=True)
        (d / ".doing").unlink(missing_ok=True)
    elif cmd == "remark-noted":  # <t> <round> <n[,m,…]>: "✓ noted by Claude", no answer (PG14: G28 A)
        d, _ = _load(args[0])
        f = d / "answers" / f"remarks-{int(args[1])}.json"
        covers = [int(x) for x in args[2].split(",") if x.strip()]
        cur = json.loads(f.read_text()) if f.exists() else []
        cur = [x for x in cur if not set(x["covers"]) & set(covers)] + [{"covers": covers, "html": "", "noted": True}]
        _write(f, json.dumps(cur, ensure_ascii=False, indent=1))
        _settle(d, args[1])  # PG25 (G59 A)
    elif cmd == "set":  # <t> intro|next|title <text>
        d, j = _load(args[0])
        j[args[1]] = args[2]
        _save(d, j)
    elif cmd == "job":  # <t> start <id> "<title>" | done <id> ["<result html>"] | fail <id> ["<why>"]
        if len(args) < 3 or args[1] not in ("start", "done", "fail") or (args[1] == "start" and len(args) < 4):
            sys.exit('parley: job <topic> start <id> "<title>" | done <id> ["<html>"] | fail <id> ["<why>"]')
        d, _ = _load(args[0])
        f = d / "jobs.json"
        with _lock(d):
            jobs = json.loads(f.read_text()) if f.exists() else []
            what, jid = args[1], args[2]
            if what == "start":
                jobs = [x for x in jobs if x["id"] != jid] + [{"id": jid, "title": args[3], "state": "running", "started": time.time()}]
            else:
                _find(jobs, jid, "job").update(state="done" if what == "done" else "failed", ended=time.time(), result=args[3] if len(args) > 3 else "")
            jobs = [x for x in jobs if x["state"] == "running" or time.time() - x.get("ended", 0) < 24 * 3600]  # finished ones stay a day
            _write(f, json.dumps(jobs, indent=1, ensure_ascii=False))
    elif cmd == "service":  # PG19 (G45 A): start <name> "<text>" | stop <name> | list: app servers Claude runs, shown in the jobs line
        if not args or args[0] not in ("start", "stop", "list") or (args[0] == "start" and len(args) < 3) or (args[0] == "stop" and len(args) < 2):
            sys.exit('parley: service start <name> "<text>" | stop <name> | list')
        TOPICS.mkdir(parents=True, exist_ok=True)
        f = TOPICS / "services.json"
        with _lock(TOPICS):
            svs = read_services()
            if args[0] == "start":
                svs = [x for x in svs if x["name"] != args[1]] + [{"name": args[1], "text": args[2], "started": time.time()}]
            elif args[0] == "stop":
                if not any(x["name"] == args[1] for x in svs):
                    sys.exit(f"parley: no service {args[1]}")
                svs = [x for x in svs if x["name"] != args[1]]
            else:
                for x in svs:
                    print(f'{x["name"]}\t{x["text"]}\tsince {time.strftime("%Y-%m-%d %H:%M", time.localtime(x["started"]))}')
                return
            _write(f, json.dumps(svs, indent=1, ensure_ascii=False))
    elif cmd == "noteanswer":  # <t> <round> "<html>": answer to the free note sent with a round
        d, j = _load(args[0])
        a = d / "answers" / f"round-{int(args[1])}.json"
        if not a.exists():
            sys.exit(f"parley: round {args[1]} of {args[0]} was not sent")
        if not json.loads(a.read_text()).get("general", "").strip():
            sys.exit(f"parley: round {args[1]} of {args[0]} has no note to answer")
        _write(a.with_suffix(".reply.html"), args[2])
        print(f"answered the note of round {args[1]}")
        _settle(d, args[1])  # PG25 (G59 A)
    elif cmd == "close":  # <t> [--force]: archive a finished topic (R1): hidden from the tabs, kept
        d, j = _load(args[0])
        if j.get("kind") in ("general", "work"):
            sys.exit(f"parley: {args[0]} is a fixed tab and is never closed")
        miss = [q["id"] for q in j["questions"] if q.get("state") == "resolved" and not q.get("spec")]
        still = [q["id"] for q in j["questions"] if q.get("state") != "resolved"]
        if (miss or still) and "--force" not in args:
            sys.exit(f"parley: not closed. open: {', '.join(still) or '-'}; no spec recorded: {', '.join(miss) or '-'} (--force to close anyway)")
        dst = TOPICS / "archive" / args[0]
        if dst.exists():
            sys.exit(f"parley: archive/{args[0]} already exists; rename it first")
        if listening(d) == "wait":
            print(f"parley: note: a session still waits on {args[0]}; stop that wait (it would run until its timeout)")
        (TOPICS / "archive").mkdir(exist_ok=True)
        for x in (".listener", ".doing", ".lock"):
            (d / x).unlink(missing_ok=True)
        d.rename(dst)
        print(f"closed: {args[0]} → archive/{args[0]}")
    elif cmd == "reopen":  # <t>: back from the archive (rare: closed too early)
        src = TOPICS / "archive" / args[0]
        if not src.is_dir():
            arch = TOPICS / "archive"
            sys.exit(f"parley: no archived topic '{args[0]}'; archived: {', '.join(p.name for p in arch.iterdir()) if arch.exists() else '-'}")
        if (TOPICS / args[0]).exists():
            sys.exit(f"parley: a topic '{args[0]}' exists already")
        src.rename(TOPICS / args[0])
        print(f"reopened: {args[0]}")
    elif cmd == "settings":  # [herald on|off | herald-policy off|need|done|all | notes N]: show or change (PG4)
        if args[:1] == ["herald"] and args[1:2] in (["on"], ["off"]):
            s = read_settings()
            s = write_settings({"herald_policy": "off" if args[1] == "off" else s["herald_last"]})
        elif args[:1] == ["herald-policy"] and len(args) == 2:
            s = write_settings({"herald_policy": args[1]})
        elif args[:1] == ["notes"] and len(args) == 2:
            s = write_settings({"notes_shown": int(args[1])})
        elif not args:
            s = read_settings()
        else:
            sys.exit("parley: settings [herald on|off | herald-policy off|need|done|all | notes <5-500>]")
        print(json.dumps(s))
    elif cmd == "herald":  # --kind need|done|info|quiet "<sentence>" (PG5: S2, R2)
        kind = args[1] if len(args) > 2 and args[0] == "--kind" else None
        if kind not in ("need", "done", "info", "quiet"):
            sys.exit('parley: herald --kind need|done|info|quiet "<one sentence>"')
        text = " ".join(args[2:]).strip()
        f = ROOT / ".herald-answer"  # PG14 (G25 A): a General answer of this turn, not rung yet
        try:
            t, _, pending = f.read_text().partition(" ")
            pending = pending.strip() if time.time() - float(t) < 900 else ""
        except (OSError, ValueError):
            pending = ""
        f.unlink(missing_ok=True)
        rings = {"off": (), "need": ("need",), "done": ("need", "done"), "all": ("need", "done", "info")}
        if pending and kind not in rings.get(read_settings()["herald_policy"], ()):
            _herald(kind, "")  # labels the turn
            print(_herald("need", pending))  # nothing else rings this turn: the General answer does
        else:  # the end-of-turn herald says more than "Claude answered your note"
            print(_herald(kind, text))
    elif cmd == "check":  # resolved questions without a spec reference
        _, j = _load(args[0])
        miss = [q["id"] for q in j["questions"] if q.get("state") == "resolved" and not q.get("spec")]
        print("all decisions recorded" if not miss else "no spec recorded: " + ", ".join(miss))
        sys.exit(1 if miss else 0)
    else:
        sys.exit(f"unknown command {cmd}")


def _follow_opt(other):
    return {"v": "F" + other, "label": f"Resolve according to {other}", "follows": other}


def TITLE_OF(topic):
    """A topic's title for spoken messages (its folder name if it has none)."""
    try:
        return json.loads((TOPICS / topic / "discussion.json").read_text()).get("title") or topic
    except (OSError, ValueError):
        return topic


def _herald(kind, text):
    """Send one herald message if the policy lets this kind ring (PG5); always marks the turn as labelled."""
    rings = {"off": (), "need": ("need",), "done": ("need", "done"), "all": ("need", "done", "info")}
    pol = read_settings()["herald_policy"]
    _write(ROOT / ".herald-last", f"{time.time()} {kind}\n")  # the Stop hook's proof that this turn was labelled
    if kind in rings.get(pol, ()) and text:
        import subprocess
        r = subprocess.run(["herald", text], capture_output=True, text=True)
        return (r.stdout or r.stderr).strip() or f"herald: exit {r.returncode}"
    return f"herald: not sent ({kind}; policy {pol})"


if __name__ == "__main__":
    if len(sys.argv) > 1:
        cli(sys.argv[1], sys.argv[2:])
        sys.exit(0)
    TOPICS.mkdir(exist_ok=True)
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except OSError as e:
        sys.exit(f"parley: cannot listen on 127.0.0.1:{PORT}: {e}")
