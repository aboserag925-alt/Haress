# Archive audio index

Sections, titles and coverage: see docs/archive-audio-coverage.md (generated from the Telegram audio metadata). Entries use `group`, `groupOrder`, `number`.

The site stores no audio. `app/v3/archive-audio.json` lists audio that is hosted on archive.org and the library page plays it with a plain audio tag from `https://archive.org/download/<identifier>/<file>` (the permalink form archive.org documents at https://archive.org/help/audio.php). The CSP already allows `media-src https:`.

```json
{
  "published": false,
  "items": [
    {
      "identifier": "sharh-sahih-muslim-01",
      "file": "majlis-01.mp3",
      "title": "شرح صحيح مسلم - المجلس 1",
      "sheikh": "د. خالد الحارس",
      "book": "صحيح مسلم",
      "part": "الجزء 1",
      "durationSeconds": 7200,
      "date": "2026-01-01"
    }
  ]
}
```

- `published` must be `true` for anything to show. Keep it `false` until the sheikh approves publishing the audio.
- `identifier` is the archive.org item id, `file` the exact file name inside the item (letters, digits, `.` `_` `-` for ids; no slashes in file names; mp3, m4a, ogg, opus, wav or flac).
- `book`, `part`, `durationSeconds` and `date` are optional.
- Bad entries are skipped silently.

## Bulk upload from a Telegram Desktop export (run on the owner's PC)

1. Telegram Desktop: open the group, Export chat history, tick only Voice messages and audio files, JSON format, size limit up to 2000 MB. This reads the files as the owner; no bot is involved.
2. Stage 1, nothing uploaded: `node scripts/data/archive-audio-prepare.js --export <ExportDir> --out out` writes `out/plan.csv`. Open it in Excel/Sheets and edit:
   - `include`: yes/no. Long audio files (15 min or more, `--min-minutes`) default to yes; voice messages and short clips default to no, so ordinary member messages are left out.
   - `group`: the book/series name (a guess from the title; fix it). The site lists groups A-Z (Arabic order).
   - `number`: order inside the group (blank = by date).
   - `group_id`: the archive.org item id for the group (letters, digits, `-`). Do not change it after uploading.
3. `pip install internetarchive`, then `ia configure` (he types his own archive.org login there; it stays on his PC).
4. Stage 2 dry run: `node scripts/data/archive-audio-prepare.js --plan out/plan.csv --sheikh "..." --out out` writes `out/archive-audio.json` (published=false) and `out/upload.csv`. Nothing is uploaded. It stops on bad or conflicting ids.
5. Upload, only after the sheikh approved publishing: same command plus `--run --confirm-rights`. One archive.org item per group, files 001, 002, ... Re-running resumes (finished files are skipped). Items are public on archive.org once uploaded.
6. Copy `out/archive-audio.json` to `app/v3/archive-audio.json` via a PR. Setting `"published": true` is a separate explicit step.

Index items may carry `group` and `number`; the library page shows them under a heading per group (A-Z), ordered by number.

## Audio hosted as GitHub release assets (haress-audio)

archive.org blocked the bulk upload as spam, so the 102 majalis are public release assets of https://github.com/aboserag925-alt/haress-audio (tag `majalis`), converted to MP3 mono 56 kbps (16 originals that were already MP3 and 3 M4A were kept as they were). In `app/v3/archive-audio.json` such an entry has `"release": true` and `"file": "majlis-NNN.mp3"`. The site builds `https://github.com/aboserag925-alt/haress-audio/releases/download/majalis/<file>` itself; the data file cannot point anywhere else. `telegramId` is the message id in the Telegram channel. The file ships with `"published": false`, so nothing shows until it is set to `true` in a separate explicit step after the sheikh approves publishing. Titles are the Telegram caption when there is one, otherwise "مجلس صوتي رقم <id>"; grouping by book (Muslim, Bukhari) is still to be done in this file (`group`, `number`).

## Daily sync from the Telegram channel (scripts/telegram-audio-sync.py)

New majalis posted in https://t.me/horaseosona are picked up by `python3 scripts/telegram-audio-sync.py --upload --apply`. It needs a Telegram user session (`TG_SESSION`, `TG_API_ID`, `TG_API_HASH`; bots cannot download files over 20 MB), `ffmpeg`, and `GH_TOKEN` with write access to `aboserag925-alt/haress-audio`. Never commit these.

- It only looks at posts newer than `content/audio-sync-state.json` (`lastMessageId`), skips clips under 15 minutes and posts whose duration (+-3 s) matches an indexed item, reads the book and number from the title, file name or caption (Arabic digits included), converts to MP3 mono 56 kbps, uploads `majlis-<id>.mp3` to release `majalis` (never overwrites an existing asset) and appends an entry to `app/v3/archive-audio.json`.
- Anything unclear (no book, no number, or the number already used by a recording of another length) is added to the hidden `draft` collection and listed in the report, never guessed.
- Without `--apply` it is a dry run that downloads nothing. The result goes into a PR for review; it does not merge or deploy.
- Baseline `lastMessageId` is 254, the newest post when the sync was written; everything up to it was already handled by the earlier imports.
