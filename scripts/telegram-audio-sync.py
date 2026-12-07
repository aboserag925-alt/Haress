#!/usr/bin/env python3
"""Daily sync: new majalis posted in the public Telegram channel -> MP3 release assets -> library index.

Reads t.me/horaseosona with a Telegram user session (never a bot: bots cap downloads at 20 MB).
For every audio post newer than content/audio-sync-state.json:lastMessageId it
  1. skips short clips (< --min-seconds, default 15 min) and exact duplicates (same duration +-3 s as an indexed item
     or as another post in the same run),
  2. reads the book and number from the file title / name / caption (Arabic digits included),
  3. converts to MP3 mono 56 kbps (an MP3 that is already <= 64 kbps is kept),
  4. uploads it as release asset majlis-<id>.mp3 of aboserag925-alt/haress-audio (tag majalis) when --upload,
  5. adds an entry to app/v3/archive-audio.json.
Anything it cannot place with confidence (no book, no number, number already taken with another duration) goes to the
hidden "draft" collection and is listed in the report, never guessed. Nothing is deleted or overwritten.

Env: TG_SESSION (StringSession), TG_API_ID, TG_API_HASH; GH_TOKEN only with --upload.
Usage: python3 scripts/telegram-audio-sync.py --work /tmp/sync [--upload] [--apply] [--since-id N] [--min-seconds N]
Without --apply the index and state file are not written (dry run: only the report is printed).
"""
import argparse, asyncio, json, os, re, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / 'app/v3/archive-audio.json'
STATE = ROOT / 'content/audio-sync-state.json'
CHANNEL = 'horaseosona'
REPO = 'aboserag925-alt/haress-audio'
TAG = 'majalis'
SHEIKH = 'الدكتور خالد الحارس'
AR = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
BOOKS = [('muslim', re.compile('مسلم')), ('bukhari', re.compile('البخاري|بخاري'))]
NUM = re.compile(r'(?:رقم|برقم|مجلس|المجلس|الجلسة|جلسة|جلسه|\(|\b)\s*_?\s*(\d{1,3})\b')


def norm(s):
    return (s or '').translate(AR)


def detect(texts):
    blob = ' '.join(norm(t) for t in texts if t)
    book = next((b for b, rx in BOOKS if rx.search(blob)), None)
    nums = []
    for t in texts:
        t = norm(t)
        t = re.sub(r'\(\d\)|\(M4A_\d+K\)|\.(mp3|m4a|ogg)', lambda m: m.group(0) if m.group(0).startswith('(') and 'M4A' not in m.group(0) else '', t)
        nums += [int(x) for x in re.findall(r'(?<!\d)(\d{1,3})(?!\d)', t)]
    nums = [n for n in nums if 0 < n < 400]
    return book, (nums[0] if len(set(nums)) == 1 else None), sorted(set(nums))


def run(*a, **k):
    return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout


def probe(path):
    out = json.loads(run('ffprobe', '-v', 'error', '-show_entries', 'format=duration,bit_rate:stream=codec_name', '-of', 'json', str(path)))
    return float(out['format']['duration']), int(out['format'].get('bit_rate') or 0), (out.get('streams') or [{}])[0].get('codec_name')


def convert(src, dst):
    dur, br, codec = probe(src)
    if src.suffix == '.mp3' and codec == 'mp3' and 0 < br <= 64000:
        dst.write_bytes(src.read_bytes())
    else:
        run('ffmpeg', '-v', 'error', '-y', '-i', str(src), '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '56k', '-write_xing', '1', str(dst))
    d2 = probe(dst)[0]
    if abs(d2 - dur) > 2:
        raise RuntimeError(f'duration mismatch {dur} vs {d2}')
    return round(d2)


def gh(method, url, token, data=None, ctype='application/json'):
    req = urllib.request.Request(url, data=data, method=method, headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'Content-Type': ctype})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read() or b'null')


def upload(path, name, token):
    rel = gh('GET', f'https://api.github.com/repos/{REPO}/releases/tags/{TAG}', token)
    if any(a['name'] == name for a in gh('GET', rel['assets_url'] + '?per_page=100', token)) or False:
        pass
    url = rel['upload_url'].split('{')[0] + '?name=' + name
    try:
        gh('POST', url, token, path.read_bytes(), 'audio/mpeg')
    except urllib.error.HTTPError as e:
        if e.code == 422:  # already exists: treat as done, never overwrite
            return 'exists'
        raise
    return 'uploaded'


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', default='/tmp/audio-sync')
    ap.add_argument('--upload', action='store_true')
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--since-id', type=int)
    ap.add_argument('--only-ids', type=str, help='comma list; process just these ids')
    ap.add_argument('--min-seconds', type=int, default=900)
    ap.add_argument('--no-dedupe', action='store_true', help='test only: ignore the duration duplicate check')
    ap.add_argument('--convert-only', action='store_true', help='download+convert but do not classify as skipped (test)')
    a = ap.parse_args()
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    from telethon.tl.types import DocumentAttributeAudio, DocumentAttributeFilename
    work = Path(a.work); work.mkdir(parents=True, exist_ok=True)
    idx = json.loads(INDEX.read_text())
    state = json.loads(STATE.read_text()) if STATE.exists() else {'channel': CHANNEL, 'lastMessageId': 0}
    since = a.since_id if a.since_id is not None else state['lastMessageId']
    only = {int(x) for x in a.only_ids.split(',')} if a.only_ids else None
    items = idx['items']
    known_durs = [i['durationSeconds'] for i in items if i.get('durationSeconds', 0) > 60]
    taken = {(i.get('collection'), i.get('number')): i['durationSeconds'] for i in items if i.get('number') is not None}
    files = {i.get('file') for i in items}
    meta = {c: next(((i['group'], i['groupOrder']) for i in items if i.get('collection') == c), None) for c in ('muslim', 'bukhari', 'draft')}
    cl = TelegramClient(StringSession(os.environ['TG_SESSION']), int(os.environ['TG_API_ID']), os.environ['TG_API_HASH'])
    await cl.connect()
    if not await cl.is_user_authorized():
        sys.exit('telegram session not authorised')
    ch = await cl.get_entity(CHANNEL)
    report, new_items, maxid = [], [], since
    msgs = [m async for m in cl.iter_messages(ch, min_id=since, limit=None) if m.document and (m.document.mime_type or '').startswith('audio')]
    for m in sorted(msgs, key=lambda m: m.id):
        if only and m.id not in only:
            continue
        maxid = max(maxid, m.id)
        at = {type(x).__name__: x for x in m.document.attributes}
        au, fn = at.get('DocumentAttributeAudio'), at.get('DocumentAttributeFilename')
        dur = getattr(au, 'duration', 0) or 0
        title, fname, cap = getattr(au, 'title', None), getattr(fn, 'file_name', None), m.message
        row = {'id': m.id, 'seconds': dur, 'title': title, 'file': fname, 'caption': cap}
        if dur < a.min_seconds and not a.convert_only:
            report.append({**row, 'result': 'skipped: short clip'}); continue
        if not a.no_dedupe and any(abs(dur - d) <= 3 for d in known_durs):
            report.append({**row, 'result': 'skipped: duplicate duration of an indexed item'}); continue
        book, number, allnums = detect([title, fname, cap])
        name = f'majlis-{m.id:03d}.mp3'
        if name in files and not a.no_dedupe:
            report.append({**row, 'result': 'skipped: file already indexed'}); continue
        src = work / f'src-{m.id}{Path(fname or "x.ogg").suffix or ".ogg"}'
        dst = work / name
        if a.apply or a.upload or a.convert_only:
            await cl.download_media(m, file=str(src))
            seconds = convert(src, dst); src.unlink()
        else:
            seconds = round(dur)  # dry run: classify from Telegram metadata, download nothing
        coll, note = book, None
        if not book or number is None:
            coll, note = 'draft', 'book or number unclear (numbers seen: %s)' % allnums
        elif (book, number) in taken and abs(taken[(book, number)] - seconds) > 3:
            coll, note = 'draft', f'number {number} already used by another recording'
        g = meta.get(coll) or (None, 9)
        e = {'release': True, 'file': name,
             'title': (f'مجلس صحيح {"مسلم" if coll == "muslim" else "البخاري"} رقم {number} · استراحة أهل الأثر' if coll in ('muslim', 'bukhari') else (title or fname or f'مجلس صوتي رقم {m.id}')),
             'sheikh': SHEIKH, 'group': g[0], 'groupOrder': g[1], 'durationSeconds': seconds,
             'date': m.date.strftime('%Y-%m-%d'), 'telegramId': m.id, 'collection': coll}
        if coll in ('muslim', 'bukhari'):
            e['number'] = number
        res = 'placed in ' + coll if not note else 'DRAFT (hidden): ' + note
        if a.upload:
            res += '; release ' + upload(dst, name, os.environ['GH_TOKEN'])
        known_durs.append(seconds)
        if coll in ('muslim', 'bukhari'):
            taken[(coll, number)] = seconds
        new_items.append(e); report.append({**row, 'result': res, 'entry': e})
    await cl.disconnect()
    print(json.dumps({'since': since, 'audioPosts': len(msgs), 'newEntries': len(new_items), 'report': report}, ensure_ascii=False, indent=1))
    if a.apply:
        idx['items'] = items + new_items
        INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=2) + '\n')
        state.update({'channel': CHANNEL, 'lastMessageId': maxid})
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n')

asyncio.run(main())
