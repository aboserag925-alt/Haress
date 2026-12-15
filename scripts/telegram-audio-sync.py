#!/usr/bin/env python3
"""Daily sync: new majalis posted in the public Telegram channel -> MP3 release assets -> library index.

Reads two public channels with a Telegram user session (never a bot: bots cap downloads at 20 MB):
t.me/horaseosona (the general audio/video channel) and t.me/recrdings (مجالس قراءة صحيح مسلم, where the
new majalis are posted first, as a video and then as an audio file).
For every audio post newer than that channel's lastMessageId in content/audio-sync-state.json it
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
# (channel username, asset-name prefix). The prefix keeps the two channels' message ids apart:
# both start low, so majlis-099 from one channel would collide with majlis-099 from the other.
CHANNELS = [('horaseosona', 'majlis'), ('recrdings', 'recrdings')]
REPO = 'aboserag925-alt/haress-audio'
TAG = 'majalis'
SHEIKH = 'الدكتور خالد الحارس'
AR = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
BOOKS = [('muslim', re.compile('مسلم')), ('bukhari', re.compile('البخاري|بخاري'))]
NUM = re.compile(r'(?:رقم|برقم|مجلس|المجلس|الجلسة|جلسة|جلسه|\(|\b)\s*_?\s*(\d{1,3})\b')
# «يبدأ من الدقيقة 13.40» on the video post: where the majlis itself starts inside the recording.
START = re.compile(r'(?:يبدأ|تبدأ|يبدا|تبدا)[^0-9]{0,20}(\d{1,2})\s*[.:٫,]\s*(\d{1,2})')


def norm(s):
    return (s or '').translate(AR)


def detect(texts):
    blob = ' '.join(norm(t) for t in texts if t)
    book = next((b for b, rx in BOOKS if rx.search(blob)), None)
    # A digit in brackets is a part marker or Telegram's duplicate suffix ("رقم 74 (1)"), never the
    # majlis number on its own; it is only used when the text has no plain number at all.
    plain, bracketed = [], []
    for t in texts:
        t = norm(t)
        t = re.sub(r'\(M4A_\d+K\)', ' ', t)
        t = re.sub(r'\.(mp3|m4a|ogg|opus|wav)$', '', t, flags=re.I)
        plain += [int(x) for x in re.findall(r'(?<!\d)(\d{1,3})(?!\d)', re.sub(r'\(\s*\d+\s*\)', ' ', t))]
        bracketed += [int(x) for x in re.findall(r'\(\s*(\d{1,3})\s*\)', t)]
    nums = [n for n in (plain if plain else bracketed) if 0 < n < 400]
    return book, (nums[0] if len(set(nums)) == 1 else None), sorted(set(nums))


def start_seconds(caption):
    m = START.search(norm(caption))
    if not m:
        return None
    return int(m.group(1)) * 60 + int(m.group(2))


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
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    # Older state files held one channel: {"channel": "horaseosona", "lastMessageId": 254}.
    seen_ids = dict(state.get('channels') or {})
    if not seen_ids and state.get('channel'):
        seen_ids[str(state['channel'])] = int(state.get('lastMessageId') or 0)
    for channel, _prefix in CHANNELS:
        seen_ids.setdefault(channel, 0)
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
    report, new_items, totals = [], [], {}
    for channel, prefix in CHANNELS:
        ch = await cl.get_entity(channel)
        since = a.since_id if a.since_id is not None else int(seen_ids.get(channel, 0))
        maxid = since
        audio_posts = 0
        msgs = [m async for m in cl.iter_messages(ch, min_id=since, limit=None)
                if m.document and (m.document.mime_type or '').startswith(('audio', 'video'))]
        for m in sorted(msgs, key=lambda m: m.id):
            maxid = max(maxid, m.id)
            mime = m.document.mime_type or ''
            if mime.startswith('video'):
                # A video post carries the note where the majlis itself starts («يبدأ من الدقيقة 13.40»).
                # The library publishes the audio, so the video is reported here and never indexed:
                # in majlis 74 the audio (7927 s) already equals the video (8751 s) minus that 13:40,
                # so seeking the audio by the same offset would cut the beginning of the majlis.
                st = start_seconds(m.message)
                if st is not None:
                    report.append({'channel': channel, 'id': m.id, 'videoStartSeconds': st,
                                   'result': 'video note only: majlis starts at %d:%02d (not indexed)' % (st // 60, st % 60)})
                continue
            audio_posts += 1
            if only and m.id not in only:
                continue
            at = {type(x).__name__: x for x in m.document.attributes}
            au, fn = at.get('DocumentAttributeAudio'), at.get('DocumentAttributeFilename')
            dur = getattr(au, 'duration', 0) or 0
            title, fname, cap = getattr(au, 'title', None), getattr(fn, 'file_name', None), m.message
            row = {'channel': channel, 'id': m.id, 'seconds': dur, 'title': title, 'file': fname, 'caption': cap}
            if dur < a.min_seconds and not a.convert_only:
                report.append({**row, 'result': 'skipped: short clip'}); continue
            if not a.no_dedupe and any(abs(dur - d) <= 3 for d in known_durs):
                report.append({**row, 'result': 'skipped: duplicate duration of an indexed item'}); continue
            book, number, allnums = detect([title, fname, cap])
            name = f'{prefix}-{m.id:03d}.mp3'
            if name in files and not a.no_dedupe:
                report.append({**row, 'result': 'skipped: file already indexed'}); continue
            src = work / f'src-{channel}-{m.id}{Path(fname or "x.ogg").suffix or ".ogg"}'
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
        totals[channel] = {'since': since, 'audioPosts': audio_posts, 'lastMessageId': maxid}
        seen_ids[channel] = maxid
    await cl.disconnect()
    print(json.dumps({'channels': totals, 'newEntries': len(new_items), 'report': report}, ensure_ascii=False, indent=1))
    if a.apply:
        idx['items'] = items + new_items
        INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=2) + '\n')
        STATE.write_text(json.dumps({'channels': seen_ids}, ensure_ascii=False, indent=2) + '\n')

asyncio.run(main())
