#!/usr/bin/env python3
"""Hermes memory: the four things a run should not have to rediscover.

One small SQLite file next to the gateway state holds four kinds of entry: a decision and why it
was made, a known error with its cause and fix, the current state of a project, and a
configuration that actually worked.

An error carries a scope as well as a project: the file or step it happened in (narration.py,
film_workflow.py, youtube-studio-title). The same message can mean different things in different
files, so the fingerprint is built from the scope and the symptom together, and the same symptom
in another scope is a separate entry with its own fix. A lookup tries the exact fingerprint first
and, when nothing matches, searches by the symptom alone so a repeat in a new file still surfaces,
returning the scope it was found in.

Every function fails open. Memory is an advantage, never a dependency: a missing, locked or
unwritable file returns an empty answer and never raises into the caller, so a task can never fail
because of it. Standard library only, and nothing here touches the network.

    hermes_memory.py --project khaled-najm --scope narration.py --remember-error --symptom ... --fix ...
    hermes_memory.py --project khaled-najm --scope narration.py --lookup --symptom ...
    hermes_memory.py --project khaled-najm --recall
    hermes_memory.py --export memory.md
"""
import argparse
import hashlib
import json
import pathlib
import re
import sqlite3
import time
from contextlib import closing
from difflib import SequenceMatcher

KINDS = ('decision', 'error', 'state', 'config')
DEFAULT_DB = pathlib.Path.home() / '.hermes' / 'memory.sqlite3'
TIMEOUT_SECONDS = 2
MAX_LIMIT = 50
# How many known errors a symptom-only search may compare. Bounded so a lookup stays fast.
SIMILAR_CANDIDATES = 200
SIMILAR_THRESHOLD = 0.6

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries(
 id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL,
 project TEXT NOT NULL,
 scope TEXT NOT NULL DEFAULT '',
 fingerprint TEXT,
 subject TEXT NOT NULL,
 detail TEXT NOT NULL DEFAULT '',
 cause TEXT NOT NULL DEFAULT '',
 fix TEXT NOT NULL DEFAULT '',
 actor TEXT NOT NULL DEFAULT '',
 hits INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS entries_error ON entries(project, fingerprint) WHERE fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS entries_project ON entries(project, kind, updated_at);
"""
# Created only after the column is known to exist, so a file written before `scope` still opens.
SCOPE_INDEX = 'CREATE INDEX IF NOT EXISTS entries_scope ON entries(project, kind, scope)'


def connect(db=DEFAULT_DB):
    path = pathlib.Path(db)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=TIMEOUT_SECONDS)
    conn.row_factory = sqlite3.Row
    return conn


def ensure_schema(conn):
    """Create the table and its indexes, and add `scope` to a file written before it existed."""
    conn.executescript(SCHEMA)
    columns = [row['name'] for row in conn.execute('PRAGMA table_info(entries)')]
    if 'scope' not in columns:
        conn.execute("ALTER TABLE entries ADD COLUMN scope TEXT NOT NULL DEFAULT ''")
    conn.execute(SCOPE_INDEX)


def normalize(text):
    return re.sub(r'\s+', ' ', str(text or '')).strip().casefold()


def fingerprint(symptom, scope=''):
    """Stable id for an error, built from its scope and its symptom together."""
    seed = normalize(scope) + '\x00' + normalize(symptom)
    return hashlib.sha256(seed.encode('utf-8')).hexdigest()[:32]


def _stamp(now=None):
    return now or time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def remember(kind, project, subject, detail='', cause='', fix='', actor='', scope='',
             fp=None, db=DEFAULT_DB, now=None):
    """Store one entry and return {'status', 'id', 'fingerprint'}.

    An error with the same scope and symptom for the same project is updated in place and its hit
    count goes up, so repeating a mistake makes the entry stronger instead of duplicating it.
    """
    try:
        if kind not in KINDS:
            raise ValueError('unknown kind')
        stamp = _stamp(now)
        with closing(connect(db)) as conn, conn:
            ensure_schema(conn)
            if kind == 'error':
                fp = fp or fingerprint(subject, scope)
                row = conn.execute(
                    'SELECT id FROM entries WHERE project=? AND fingerprint=?', (project, fp)).fetchone()
                if row:
                    conn.execute(
                        'UPDATE entries SET detail=?,cause=?,fix=?,actor=?,hits=hits+1,updated_at=? WHERE id=?',
                        (detail, cause, fix, actor, stamp, row['id']))
                    return {'status': 'updated', 'id': row['id'], 'fingerprint': fp, 'scope': scope}
            cursor = conn.execute(
                'INSERT INTO entries(kind,project,scope,fingerprint,subject,detail,cause,fix,actor,created_at,updated_at)'
                ' VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                (kind, project, scope, fp if kind == 'error' else None, subject, detail, cause, fix,
                 actor, stamp, stamp))
            return {'status': 'stored', 'id': cursor.lastrowid,
                    'fingerprint': fp if kind == 'error' else None, 'scope': scope}
    except (OSError, sqlite3.Error, ValueError) as error:
        return {'status': 'unavailable', 'error': str(error)[:200]}


def remember_error(project, symptom, cause, fix, scope='', actor='', db=DEFAULT_DB, now=None):
    return remember('error', project, symptom, cause=cause, fix=fix, actor=actor, scope=scope, db=db, now=now)


def _by_symptom(conn, project, symptom):
    """Closest known error for this symptom, whatever scope it was recorded in."""
    wanted = normalize(symptom)
    if not wanted:
        return None, 'none'
    rows = conn.execute(
        "SELECT subject,scope,cause,fix,actor,updated_at,hits FROM entries WHERE project=? AND kind='error'"
        " ORDER BY hits DESC,updated_at DESC LIMIT ?", (project, SIMILAR_CANDIDATES)).fetchall()
    for row in rows:
        if normalize(row['subject']) == wanted:
            return dict(row), 'symptom'
    best, score = None, 0.0
    for row in rows:
        ratio = SequenceMatcher(None, wanted, normalize(row['subject'])).ratio()
        if ratio > score:
            best, score = dict(row), ratio
    if best and score >= SIMILAR_THRESHOLD:
        return best, 'similar'
    return None, 'none'


def recall(project, fingerprint_value=None, symptom=None, scope=None, limit=20, db=DEFAULT_DB):
    """One bounded read for the start of a task.

    Lookup order: the exact fingerprint (scope + symptom) first; if nothing matches, the symptom
    alone, returning the closest match together with the scope it was recorded in. `match_kind`
    says which of the two answered: 'fingerprint', 'symptom', 'similar' or 'none'.
    """
    empty = {'status': 'unavailable', 'project': project, 'found': None, 'match': None,
             'match_kind': None, 'errors': [], 'decisions': [], 'state': {}, 'configs': []}
    try:
        limit = max(1, min(int(limit), MAX_LIMIT))
        with closing(connect(db)) as conn:
            ensure_schema(conn)
            out = {'status': 'ok', 'project': project, 'found': None, 'match': None,
                   'match_kind': None, 'errors': [], 'decisions': [], 'state': {}, 'configs': []}
            lookup = fingerprint_value or (fingerprint(symptom, scope or '') if symptom and scope is not None else '')
            match, kind = None, 'none'
            if lookup:
                row = conn.execute(
                    'SELECT subject,scope,cause,fix,actor,updated_at,hits FROM entries'
                    ' WHERE project=? AND fingerprint=? LIMIT 1', (project, lookup)).fetchone()
                if row:
                    match, kind = dict(row), 'fingerprint'
            if match is None and symptom:
                match, kind = _by_symptom(conn, project, symptom)
            if lookup or symptom:
                out['found'] = match is not None
                out['match'] = match
                out['match_kind'] = kind
                if match:
                    out['errors'].append(match)
            else:
                out['errors'] = [dict(r) for r in conn.execute(
                    'SELECT subject,scope,cause,fix,actor,updated_at,hits FROM entries'
                    ' WHERE project=? AND kind=? ORDER BY hits DESC,updated_at DESC LIMIT ?',
                    (project, 'error', limit))]
            out['decisions'] = [dict(r) for r in conn.execute(
                'SELECT subject,scope,detail,actor,updated_at FROM entries'
                ' WHERE project=? AND kind=? ORDER BY updated_at DESC LIMIT ?', (project, 'decision', limit))]
            out['configs'] = [dict(r) for r in conn.execute(
                'SELECT subject,scope,detail,updated_at FROM entries'
                ' WHERE project=? AND kind=? ORDER BY updated_at DESC LIMIT ?', (project, 'config', limit))]
            for row in conn.execute(
                    'SELECT subject,scope,detail,updated_at FROM entries'
                    ' WHERE project=? AND kind=? ORDER BY updated_at DESC LIMIT ?', (project, 'state', limit)):
                out['state'][row['subject']] = row['detail']
            return out
    except (OSError, sqlite3.Error, ValueError):
        return empty


def export_markdown(project=None, db=DEFAULT_DB):
    """Human-readable dump. The database stays the source of truth; this is for reading and diffs."""
    try:
        with closing(connect(db)) as conn:
            ensure_schema(conn)
            query = 'SELECT * FROM entries'
            params = ()
            if project:
                query += ' WHERE project=?'
                params = (project,)
            rows = [dict(r) for r in conn.execute(query + ' ORDER BY project,kind,updated_at DESC', params)]
    except (OSError, sqlite3.Error, ValueError):
        return '# Hermes memory\n\n(memory unavailable)\n'
    lines = ['# Hermes memory', '']
    if not rows:
        lines.append('(empty)')
    current = None
    for row in rows:
        if row['project'] != current:
            current = row['project']
            if len(lines) > 2:
                lines.append('')
            lines += ['## ' + current, '']
        where = ' [' + row['scope'] + ']' if row['scope'] else ''
        head = '- **%s**%s %s' % (row['kind'], where, row['subject'])
        if row['kind'] == 'error':
            head += ' (%d hit%s)' % (row['hits'], '' if row['hits'] == 1 else 's')
        lines.append(head)
        for label, key in (('why', 'detail'), ('cause', 'cause'), ('fix', 'fix')):
            if row[key]:
                lines.append('  - %s: %s' % (label, row[key]))
        if row['actor']:
            lines.append('  - decided by: %s' % row['actor'])
        lines.append('  - %s' % row['updated_at'])
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser(description='Local memory for Hermes: decisions, known errors, state, configs.')
    parser.add_argument('--db', default=str(DEFAULT_DB))
    parser.add_argument('--project', required=True)
    parser.add_argument('--scope', default=None, help='file or step the entry belongs to')
    parser.add_argument('--limit', type=int, default=20)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--remember-error', action='store_true')
    mode.add_argument('--remember-decision', action='store_true')
    mode.add_argument('--remember-state', action='store_true')
    mode.add_argument('--remember-config', action='store_true')
    mode.add_argument('--lookup', action='store_true')
    mode.add_argument('--recall', action='store_true')
    mode.add_argument('--export', nargs='?', const='', metavar='PATH')
    parser.add_argument('--subject', default='')
    parser.add_argument('--detail', default='')
    parser.add_argument('--symptom', default='')
    parser.add_argument('--cause', default='')
    parser.add_argument('--fix', default='')
    parser.add_argument('--actor', default='')
    parser.add_argument('--fingerprint', default='')
    args = parser.parse_args()

    if args.export is not None:
        target = pathlib.Path(args.export) if args.export else pathlib.Path(args.db).parent / 'memory.md'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(export_markdown(args.project, args.db), encoding='utf-8')
        print(json.dumps({'status': 'exported', 'path': str(target)}))
        return

    if args.lookup:
        if not args.fingerprint and not args.symptom:
            parser.error('--lookup needs --fingerprint or --symptom')
        result = recall(args.project, fingerprint_value=args.fingerprint or None, symptom=args.symptom or None,
                        scope=args.scope, limit=args.limit, db=args.db)
        print(json.dumps({'status': result['status'], 'found': bool(result['found']),
                          'match_kind': result['match_kind'], 'error': result['match']}))
        return

    if args.recall:
        print(json.dumps(recall(args.project, limit=args.limit, db=args.db)))
        return

    if args.remember_error:
        if not args.symptom or not args.fix:
            parser.error('--remember-error needs --symptom and --fix')
        if not args.scope:
            parser.error('--remember-error needs --scope: the same symptom in another file is another error')
        print(json.dumps(remember_error(args.project, args.symptom, args.cause, args.fix,
                                        scope=args.scope, actor=args.actor, db=args.db)))
        return

    kind = 'decision' if args.remember_decision else 'state' if args.remember_state else 'config'
    subject = args.subject or args.symptom
    if not subject:
        parser.error('this entry needs --subject')
    print(json.dumps(remember(kind, args.project, subject, detail=args.detail, cause=args.cause,
                              fix=args.fix, actor=args.actor, scope=args.scope or '', db=args.db)))


if __name__ == '__main__':
    main()
