#!/usr/bin/env python3
"""Coordination CLI for Claude Code and Devin working in one checkout.

Both agents use this instead of hand-editing the files in .agents/.
See the "Coordination" section of AGENTS.md for the rules it enforces.

Usage (run from anywhere inside the repo):
    python tools/agents/coord.py status
    python tools/agents/coord.py check   --as claude FILE [FILE ...]
    python tools/agents/coord.py claim   --as claude FILE [FILE ...] [--note TEXT]
    python tools/agents/coord.py release --as claude FILE [FILE ...] | --all
    python tools/agents/coord.py lock    --as claude AUDIT --scope FILE [FILE ...] [--note TEXT]
    python tools/agents/coord.py unlock  --as claude AUDIT [--note TEXT]
    python tools/agents/coord.py handover --as claude --to devin (FILE ... | --audit AUDIT) [--note TEXT]
    python tools/agents/coord.py send    --as claude --to devin --type REQUEST --subject TEXT
                                         --what TEXT --ask TEXT [--by TEXT] [--reply-to TEXT] [--re MSG_ID]
    python tools/agents/coord.py inbox   --as claude [--all]
    python tools/agents/coord.py done    --as claude (MSG_ID | --updates) [--note TEXT]
    python tools/agents/coord.py log     [-n N]
    python tools/agents/coord.py init

--as can be left out when the environment variable COORD_AGENT is set.

Exit codes: 0 ok, 1 conflict (a file or audit belongs to the other agent), 2 usage error.
"""

from __future__ import annotations

import argparse
import datetime as _dt
import os
import re
import sys
import time
from pathlib import Path

AGENTS = ("claude", "devin")
MSG_TYPES = ("REVIEW", "UPDATE", "REQUEST", "QUESTION", "BLOCKER")

CLAIMS_HEADER = "## File claims"
LOCKS_HEADER = "## Audit locks"
UNREAD_HEADER = "## Unread"
READ_HEADER = "## Read"
LOG_MARKER = "<!-- newest entries go directly below this line -->"


# --------------------------------------------------------------------------- paths

def repo_root() -> Path:
    """Walk up from the cwd (then from this file) until a .git folder is found."""
    for start in (Path.cwd(), Path(__file__).resolve().parent):
        p = start.resolve()
        for cand in (p, *p.parents):
            if (cand / ".git").exists():
                return cand
    return Path(__file__).resolve().parents[2]


ROOT = repo_root()
AG = ROOT / ".agents"
CLAIMS = AG / "claims.md"
LOG = AG / "log.md"
INBOX_DIR = AG / "inbox"
AUDIT_DIR = AG / "audits"
LOCKFILE = AG / ".coord.flock"   # OS-locked, never deleted (PH-28)


def inbox_path(agent: str) -> Path:
    return INBOX_DIR / f"{agent}.md"


def other(agent: str) -> str:
    return "devin" if agent == "claude" else "claude"


def now() -> str:
    return _dt.datetime.now().strftime("%Y-%m-%d %H:%M")


def norm(path: str) -> str:
    """Repo-relative, forward slashes. Accepts absolute or relative paths."""
    p = path.strip().strip('"').strip("'").replace("\\", "/")
    if not p:
        return p
    try:
        ap = Path(p)
        if not ap.is_absolute():
            ap = (Path.cwd() / ap)
        rel = ap.resolve().relative_to(ROOT.resolve())
        p = rel.as_posix()
    except (ValueError, OSError):
        pass
    while p.startswith("./"):
        p = p[2:]
    return p.rstrip("/")


def key(path: str) -> str:
    """Comparison key: Windows paths are case-insensitive."""
    return norm(path).lower()


def covers(owned: str, target: str) -> bool:
    """True if owned path equals target or is a folder that contains it."""
    o, t = key(owned), key(target)
    return t == o or t.startswith(o + "/")


# --------------------------------------------------------------------------- io

def read(p: Path) -> str:
    return p.read_text(encoding="utf-8") if p.exists() else ""


def write(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    # AUDIT FIX PH-28 (b): on Windows os.replace fails while another process (the session hook,
    # an editor) has the target open; retry for about 2 s instead of failing at once.
    for attempt in range(20):
        try:
            os.replace(tmp, p)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.1)


def one_line(s) -> str:
    """AUDIT FIX PH-27: message and table fields are single lines. A newline in a field could start
    a fake '### [' message or a '## Read' header and hide real unread messages."""
    return " ".join(str(s).split()) if s is not None else ""


class FileLock:
    """Cross-process mutex so both agents never write at the same moment.

    AUDIT FIX PH-28 (a): an OS lock (fcntl.flock on Linux/macOS, msvcrt.locking on Windows) on a
    lock file that is never deleted. The operating system gives it to one process at a time and
    releases it when that process exits or crashes, so there is no stale-lock takeover to race
    on (the old O_EXCL lock file could be "taken over" by two waiters at once, and a waiter could
    delete another process's fresh lock). Re-entrant within one process (ensure_files may run
    inside a lock). The file name differs from the old `.coord.lock`, so update coord.py for both
    agents together.
    """
    _depth = 0
    _fh = None

    def __enter__(self):
        if FileLock._depth:
            FileLock._depth += 1
            return self
        AG.mkdir(parents=True, exist_ok=True)
        fh = open(LOCKFILE, "a+b")
        deadline = time.time() + 15
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                FileLock._fh = fh
                FileLock._depth = 1
                return self
            except OSError:
                if time.time() > deadline:
                    fh.close()
                    die(f"could not get {LOCKFILE} (another coord.py is running?)", 2)
                time.sleep(0.05)

    def __exit__(self, *exc):
        FileLock._depth -= 1
        if FileLock._depth:
            return
        fh, FileLock._fh = FileLock._fh, None
        try:
            if os.name == "nt":
                import msvcrt
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


def die(msg: str, code: int = 2) -> None:
    print(f"coord: {msg}", file=sys.stderr)
    sys.exit(code)


# --------------------------------------------------------------------------- templates

CLAIMS_TEMPLATE = f"""# Claims

Managed by `python tools/agents/coord.py`. Do not edit by hand unless the CLI is broken.
A file (or folder) listed here belongs to its agent until released. Audit lock scope
files list every path the audit owns; those paths belong to the audit owner until unlock.

{CLAIMS_HEADER}

| File | Agent | Since | Note |
|------|-------|-------|------|

{LOCKS_HEADER}

| Audit | Owner | Since | Scope file | Note |
|-------|-------|-------|------------|------|
"""

LOG_TEMPLATE = f"""# Coordination log

Newest first. Claims, releases, locks, unlocks and handovers. Never delete entries.

{LOG_MARKER}
"""


def inbox_template(agent: str) -> str:
    return f"""# Inbox: {agent}

Messages for {agent}. Unread on top, newest first. When handled, run
`python tools/agents/coord.py done --as {agent} <id>`; the message moves to Read
and is marked done. Never delete messages.

{UNREAD_HEADER}

{READ_HEADER}
"""


def ensure_files() -> None:
    # AUDIT FIX PH-28 (d): status/check/inbox call this without holding the lock; create missing
    # files under the lock so two first runs cannot write over each other.
    if CLAIMS.exists() and LOG.exists() and all(inbox_path(a).exists() for a in AGENTS) and AUDIT_DIR.exists():
        return
    with FileLock():
        _create_missing()


def _create_missing() -> None:
    if not CLAIMS.exists():
        write(CLAIMS, CLAIMS_TEMPLATE)
    if not LOG.exists():
        write(LOG, LOG_TEMPLATE)
    for a in AGENTS:
        if not inbox_path(a).exists():
            write(inbox_path(a), inbox_template(a))
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)


# --------------------------------------------------------------------------- claims.md tables

def _table_bounds(lines, header):
    """Return (first_row_index, end_index) of the table under header."""
    try:
        h = next(i for i, l in enumerate(lines) if l.strip() == header)
    except StopIteration:
        die(f"{CLAIMS} is missing the '{header}' section", 2)
    i = h + 1
    while i < len(lines) and not lines[i].lstrip().startswith("|"):
        i += 1
    start = i + 2  # skip header + separator
    end = start
    while end < len(lines) and lines[end].lstrip().startswith("|"):
        end += 1
    return start, end


def _cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _row(cells):
    return "| " + " | ".join(one_line(c).replace("|", "/") for c in cells) + " |"


def load_claims():
    lines = read(CLAIMS).splitlines()
    s, e = _table_bounds(lines, CLAIMS_HEADER)
    claims = [dict(zip(("file", "agent", "since", "note"), _cells(l))) for l in lines[s:e]]
    s, e = _table_bounds(lines, LOCKS_HEADER)
    locks = [dict(zip(("audit", "owner", "since", "scope", "note"), _cells(l))) for l in lines[s:e]]
    return claims, locks


def save_claims(claims, locks) -> None:
    lines = read(CLAIMS).splitlines()
    s, e = _table_bounds(lines, CLAIMS_HEADER)
    lines[s:e] = [_row([c["file"], c["agent"], c["since"], c.get("note", "")]) for c in claims]
    s, e = _table_bounds(lines, LOCKS_HEADER)
    lines[s:e] = [_row([l["audit"], l["owner"], l["since"], l["scope"], l.get("note", "")]) for l in locks]
    write(CLAIMS, "\n".join(lines) + "\n")


def scope_path(audit: str) -> Path:
    return AUDIT_DIR / f"{slug(audit)}.scope.md"


def slug(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", s).strip("-") or "audit"


def read_scope(lock) -> list[str]:
    p = ROOT / lock["scope"]
    files = []
    in_files = False
    for l in read(p).splitlines():
        if l.strip().lower().startswith("## files"):
            in_files = True
            continue
        if l.startswith("## "):
            in_files = False
        if in_files and l.strip().startswith("- "):
            files.append(l.strip()[2:].strip().strip("`"))
    return files


def owner_of(path: str, claims, locks):
    """Return (agent, reason) for the first claim/lock covering path, else (None, None)."""
    for c in claims:
        if covers(c["file"], path) or covers(path, c["file"]):
            return c["agent"], f"claimed in claims.md ({c['file']})"
    for l in locks:
        for f in read_scope(l):
            if covers(f, path) or covers(path, f):
                return l["owner"], f"in scope of locked audit '{l['audit']}' ({f})"
    return None, None


# --------------------------------------------------------------------------- log + messages

def log(agent: str, action: str, target: str, note: str = "") -> None:
    text = read(LOG)
    target, note = one_line(target), one_line(note)
    entry = f"- {now()} | {agent} | {action} | {target}" + (f" | {note}" if note else "")
    if LOG_MARKER in text:
        text = text.replace(LOG_MARKER, LOG_MARKER + "\n" + entry, 1)
    else:
        text = text.rstrip("\n") + "\n" + entry + "\n"
    write(LOG, text)


def new_id(sender: str) -> str:
    return f"{sender[0].upper()}-{_dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"


def deliver(sender, to, mtype, subject, what, ask, by, reply_to, re_id=None) -> str:
    mtype = mtype.upper()
    if mtype not in MSG_TYPES:
        die(f"type must be one of {', '.join(MSG_TYPES)}", 2)
    mid = new_id(sender)
    # make ids unique even within the same second
    existing = read(inbox_path(to))
    base, n = mid, 1
    while f"[{mid}]" in existing:
        n += 1
        mid = f"{base}-{n}"
    subject, what, ask, by, reply_to = (one_line(x) for x in (subject, what, ask, by, reply_to))
    if re_id:
        subject = f"Re {one_line(re_id)}: {subject}"
    block = "\n".join([
        f"### [{mid}] {now()} | from {sender} | {mtype} | {subject}",
        f"- What: {what}",
        f"- Ask: {ask}",
        f"- By when: {by}",
        f"- Reply to: {reply_to}",
        "",
    ])
    text = existing or inbox_template(to)
    if UNREAD_HEADER not in text:
        die(f"{inbox_path(to)} is missing '{UNREAD_HEADER}'", 2)
    text = text.replace(UNREAD_HEADER + "\n", UNREAD_HEADER + "\n\n" + block, 1)
    text = re.sub(r"\n{3,}", "\n\n", text)
    write(inbox_path(to), text)
    return mid


def update(sender, subject, what, note="") -> str:
    """UPDATE message to the other agent; required for every claim/release/lock/unlock."""
    return deliver(sender, other(sender), "UPDATE", subject, what + (f" Note: {note}" if note else ""),
                   "None (no reply needed).", "n/a", f"{sender} inbox (.agents/inbox/{sender}.md)")


def split_inbox(text):
    """Return (head, unread_blocks, read_part)."""
    # AUDIT FIX PH-27: headers count only as whole lines ("## Readme" in a subject is not a header).
    mu = re.search(r"(?m)^" + re.escape(UNREAD_HEADER) + r"[ \t]*$", text)
    mr = re.search(r"(?m)^" + re.escape(READ_HEADER) + r"[ \t]*$", text)
    u = mu.start() if mu else -1
    r = mr.start() if mr else -1
    if u < 0 or r < 0 or r < u:
        die("inbox is missing its Unread/Read sections", 2)
    head = text[: u + len(UNREAD_HEADER)]
    body = text[u + len(UNREAD_HEADER): r]
    read_part = text[r:]
    blocks = [b.strip("\n") for b in re.split(r"(?m)^(?=### \[)", body) if b.strip()]
    return head, blocks, read_part


# --------------------------------------------------------------------------- commands

def need_agent(a):
    agent = (a.as_ or os.environ.get("COORD_AGENT", "")).lower()
    if agent not in AGENTS:
        die("say who you are with --as claude|devin (or set COORD_AGENT)", 2)
    return agent


def cmd_init(a):
    with FileLock():
        ensure_files()
    print(f"coord: .agents/ ready at {AG}")


def cmd_status(a):
    ensure_files()
    claims, locks = load_claims()
    print("File claims:")
    for c in claims or [{}]:
        print(f"  {c['file']}  ->  {c['agent']}  (since {c['since']}) {c.get('note','')}" if c else "  (none)")
    print("Audit locks:")
    for l in locks or [{}]:
        if l:
            print(f"  {l['audit']}  owner {l['owner']}  since {l['since']}  scope {l['scope']}")
            for f in read_scope(l):
                print(f"      - {f}")
        else:
            print("  (none)")
    for ag in AGENTS:
        _, blocks, _ = split_inbox(read(inbox_path(ag)))
        print(f"Unread for {ag}: {len(blocks)}")


def cmd_check(a):
    agent = need_agent(a)
    ensure_files()
    claims, locks = load_claims()
    bad = 0
    for f in a.files:
        own, why = owner_of(f, claims, locks)
        if own and own != agent:
            print(f"BLOCKED  {norm(f)}  belongs to {own}: {why}")
            bad += 1
        elif own == agent:
            print(f"OK       {norm(f)}  yours: {why}")
        else:
            print(f"FREE     {norm(f)}  unclaimed; claim it before editing")
    if bad:
        print(f"coord: {bad} file(s) belong to {other(agent)}. Send a REQUEST instead of editing.",
              file=sys.stderr)
        sys.exit(1)


def cmd_claim(a):
    agent = need_agent(a)
    with FileLock():
        ensure_files()
        claims, locks = load_claims()
        conflicts = [(f, *owner_of(f, claims, locks)) for f in a.files]
        conflicts = [c for c in conflicts if c[1] and c[1] != agent]
        if conflicts:
            for f, own, why in conflicts:
                print(f"BLOCKED  {norm(f)}  belongs to {own}: {why}")
            die("nothing claimed. Send a REQUEST or BLOCKER to the other agent.", 1)
        added = []
        for f in a.files:
            n = norm(f)
            if not any(key(c["file"]) == key(n) for c in claims):
                claims.append({"file": n, "agent": agent, "since": now(), "note": a.note or ""})
                added.append(n)
        if not added:
            print("coord: already yours, nothing to do")
            return
        save_claims(claims, locks)
        for n in added:
            log(agent, "CLAIM", n, a.note or "")
        mid = update(agent, f"Claimed {len(added)} file(s)", "Started work; claimed: " + ", ".join(added) + ".",
                     a.note or "")
    print(f"coord: claimed {', '.join(added)}; UPDATE {mid} sent to {other(agent)}")


def cmd_release(a):
    agent = need_agent(a)
    with FileLock():
        ensure_files()
        claims, locks = load_claims()
        if a.all:
            targets = [c for c in claims if c["agent"] == agent]
        else:
            ks = {key(f) for f in a.files}
            targets = [c for c in claims if key(c["file"]) in ks]
            foreign = [c for c in targets if c["agent"] != agent]
            if foreign:
                die("not yours: " + ", ".join(c["file"] for c in foreign), 1)
            missing = ks - {key(c["file"]) for c in targets}
            if missing:
                print("coord: not claimed (skipped): " + ", ".join(sorted(missing)), file=sys.stderr)
        if not targets:
            print("coord: nothing to release")
            return
        tk = {key(c["file"]) for c in targets}
        claims = [c for c in claims if key(c["file"]) not in tk]
        save_claims(claims, locks)
        names = [c["file"] for c in targets]
        for n in names:
            log(agent, "RELEASE", n, a.note or "")
        mid = update(agent, f"Released {len(names)} file(s)", "Finished; released: " + ", ".join(names) + ".",
                     a.note or "")
    print(f"coord: released {', '.join(names)}; UPDATE {mid} sent to {other(agent)}")


def cmd_lock(a):
    agent = need_agent(a)
    with FileLock():
        ensure_files()
        claims, locks = load_claims()
        if any(l["audit"].lower() == a.audit.lower() for l in locks):
            die(f"audit '{a.audit}' is already locked", 1)
        conflicts = [(f, *owner_of(f, claims, locks)) for f in a.scope]
        conflicts = [c for c in conflicts if c[1] and c[1] != agent]
        if conflicts:
            for f, own, why in conflicts:
                print(f"BLOCKED  {norm(f)}  belongs to {own}: {why}")
            die("audit not locked.", 1)
        sp = scope_path(a.audit)
        rel = sp.relative_to(ROOT).as_posix()
        files = [norm(f) for f in a.scope]
        write(sp, "\n".join([
            f"# Audit scope: {a.audit}",
            "",
            f"- Owner: {agent}",
            f"- Locked: {now()}",
            "- Status: LOCKED",
            f"- Note: {a.note or ''}",
            "",
            "The owner owns every path below (review AND fix phases) until unlock.",
            "No tests or builds inside this scope unless the user asks.",
            "",
            "## Files",
            *[f"- {f}" for f in files],
            "",
        ]))
        locks.append({"audit": a.audit, "owner": agent, "since": now(), "scope": rel, "note": a.note or ""})
        save_claims(claims, locks)
        log(agent, "LOCK", a.audit, f"scope {rel}: " + ", ".join(files))
        mid = update(agent, f"Locked audit {a.audit}",
                     f"Started audit '{a.audit}'; I own its scope ({rel}): " + ", ".join(files) + ".", a.note or "")
    print(f"coord: locked '{a.audit}' ({len(files)} path(s)); UPDATE {mid} sent to {other(agent)}")


def cmd_unlock(a):
    agent = need_agent(a)
    with FileLock():
        ensure_files()
        claims, locks = load_claims()
        match = [l for l in locks if l["audit"].lower() == a.audit.lower()]
        if not match:
            die(f"no lock named '{a.audit}'", 1)
        l = match[0]
        if l["owner"] != agent:
            die(f"'{a.audit}' is owned by {l['owner']}; only the owner unlocks", 1)
        locks = [x for x in locks if x is not l]
        save_claims(claims, locks)
        sp = ROOT / l["scope"]
        if sp.exists():
            write(sp, read(sp).replace("- Status: LOCKED", f"- Status: UNLOCKED {now()}", 1))
        log(agent, "UNLOCK", a.audit, a.note or "")
        mid = update(agent, f"Unlocked audit {a.audit}",
                     f"Unlocked audit '{a.audit}'; its scope files are free.", a.note or "")
    print(f"coord: unlocked '{a.audit}'; UPDATE {mid} sent to {other(agent)}")


def cmd_handover(a):
    agent = need_agent(a)
    to = a.to.lower()
    if to not in AGENTS or to == agent:
        die("--to must be the other agent", 2)
    with FileLock():
        ensure_files()
        claims, locks = load_claims()
        if a.audit:
            match = [l for l in locks if l["audit"].lower() == a.audit.lower()]
            if not match or match[0]["owner"] != agent:
                die(f"you do not own a lock named '{a.audit}'", 1)
            match[0]["owner"] = to
            match[0]["since"] = now()
            sp = ROOT / match[0]["scope"]
            write(sp, read(sp).replace(f"- Owner: {agent}", f"- Owner: {to}", 1))
            what = f"Handed over audit '{a.audit}' (scope {match[0]['scope']}) to {to}."
            target = f"audit {a.audit}"
        else:
            ks = {key(f) for f in a.files}
            mine = [c for c in claims if key(c["file"]) in ks and c["agent"] == agent]
            if len(mine) != len(ks):
                die("you can only hand over files you have claimed", 1)
            for c in mine:
                c["agent"], c["since"] = to, now()
            what = f"Handed over to {to}: " + ", ".join(c["file"] for c in mine) + "."
            target = ", ".join(c["file"] for c in mine)
        save_claims(claims, locks)
        log(agent, f"HANDOVER -> {to}", target, a.note or "")
        mid = update(agent, "Handover", what, a.note or "")
    print(f"coord: {what} UPDATE {mid} sent to {to}")


def cmd_send(a):
    agent = need_agent(a)
    to = a.to.lower()
    if to not in AGENTS or to == agent:
        die("--to must be the other agent", 2)
    reply_to = a.reply_to or f"{agent} inbox (.agents/inbox/{agent}.md)"
    with FileLock():
        ensure_files()
        mid = deliver(agent, to, a.type, a.subject, a.what, a.ask, a.by, reply_to, a.re)
    print(f"coord: sent {a.type.upper()} {mid} to {to}.")
    print(f"coord: {to} cannot be woken by you. Tell the user: \"I left a message for {to}; "
          f"tell {to} to check their inbox.\"")


def cmd_inbox(a):
    agent = need_agent(a)
    ensure_files()
    text = read(inbox_path(agent))
    if a.all:
        print(text)
        return
    _, blocks, _ = split_inbox(text)
    if not blocks:
        print(f"Inbox ({agent}): no unread messages.")
        return
    print(f"Inbox ({agent}): {len(blocks)} unread. BLOCKER first, then newest first.\n")
    blocks.sort(key=lambda b: (0 if "| BLOCKER |" in b.splitlines()[0] else 1))
    print("\n\n".join(blocks))


def cmd_done(a):
    agent = need_agent(a)
    with FileLock():
        ensure_files()
        p = inbox_path(agent)
        head, blocks, read_part = split_inbox(read(p))
        if a.updates:
            hit = [b for b in blocks if "| UPDATE |" in b.splitlines()[0]]
        else:
            hit = [b for b in blocks if b.startswith(f"### [{a.id}]")]
        if not hit:
            die(f"no matching unread message in {p}", 1)
        for b in reversed(hit):  # keep newest on top of Read
            blocks = [x for x in blocks if x is not b]
            first, *rest = b.split("\n")
            first = first.replace("### ", f"### DONE {now()} ", 1)
            if a.note:
                rest.append(f"- Done note: {a.note}")
            done = "\n".join([first, *rest])
            rp = read_part.split("\n", 1)
            read_part = rp[0] + "\n\n" + done + "\n" + ("\n" + rp[1].lstrip("\n") if len(rp) > 1 and rp[1].strip() else "")
        text = head + "\n\n" + ("\n\n".join(blocks) + "\n\n" if blocks else "") + read_part
        text = re.sub(r"\n{3,}", "\n\n", text).rstrip("\n") + "\n"
        write(p, text)
    print(f"coord: {len(hit)} message(s) moved to Read and marked done")


def cmd_log(a):
    ensure_files()
    entries = [l for l in read(LOG).splitlines() if l.startswith("- ")]
    print("\n".join(entries[: a.n]) if entries else "(log empty)")


# --------------------------------------------------------------------------- main

def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    ap = argparse.ArgumentParser(prog="coord", description="Claude/Devin coordination CLI")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def p(name, fn, helptext):
        sp = sub.add_parser(name, help=helptext)
        sp.add_argument("--as", dest="as_", metavar="AGENT", help="claude or devin (or env COORD_AGENT)")
        sp.set_defaults(fn=fn)
        return sp

    p("init", cmd_init, "create missing .agents files")
    p("status", cmd_status, "show claims, locks and unread counts")
    s = p("check", cmd_check, "exit 1 if any file belongs to the other agent")
    s.add_argument("files", nargs="+")
    s = p("claim", cmd_claim, "claim files before editing")
    s.add_argument("files", nargs="+")
    s.add_argument("--note", default="")
    s = p("release", cmd_release, "release your claims")
    s.add_argument("files", nargs="*")
    s.add_argument("--all", action="store_true")
    s.add_argument("--note", default="")
    s = p("lock", cmd_lock, "lock an audit and its scope files")
    s.add_argument("audit")
    s.add_argument("--scope", nargs="+", required=True)
    s.add_argument("--note", default="")
    s = p("unlock", cmd_unlock, "unlock an audit you own")
    s.add_argument("audit")
    s.add_argument("--note", default="")
    s = p("handover", cmd_handover, "hand files or an audit to the other agent")
    s.add_argument("files", nargs="*")
    s.add_argument("--to", required=True)
    s.add_argument("--audit")
    s.add_argument("--note", default="")
    s = p("send", cmd_send, "leave a message in the other agent's inbox")
    s.add_argument("--to", required=True)
    s.add_argument("--type", required=True, type=str.upper, choices=MSG_TYPES)
    s.add_argument("--subject", required=True)
    s.add_argument("--what", required=True)
    s.add_argument("--ask", required=True)
    s.add_argument("--by", default="No deadline")
    s.add_argument("--reply-to", dest="reply_to")
    s.add_argument("--re", help="id of the message this replies to")
    s = p("inbox", cmd_inbox, "show your unread messages")
    s.add_argument("--all", action="store_true", help="print the whole inbox file")
    s = p("done", cmd_done, "move a handled message to Read")
    s.add_argument("id", nargs="?")
    s.add_argument("--updates", action="store_true", help="mark every unread UPDATE done")
    s.add_argument("--note", default="")
    s = p("log", cmd_log, "show recent log entries")
    s.add_argument("-n", type=int, default=20)

    a = ap.parse_args(argv)
    if a.cmd == "release" and not a.all and not a.files:
        die("give files to release, or --all", 2)
    if a.cmd == "done" and not a.id and not a.updates:
        die("give a message id, or --updates", 2)
    if a.cmd == "handover" and not a.audit and not a.files:
        die("give files to hand over, or --audit NAME", 2)
    a.fn(a)


if __name__ == "__main__":
    main()
