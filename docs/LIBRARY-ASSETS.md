# Library assets (books reader)

The production Worker serves a PDF reader and 35 PDF parts that are not stored in git.

- pdf.js: `scripts/vendor-pdfjs.sh` copies pdfjs-dist 5.4.624 into `app/vendor/pdfjs/` and checks sha256 against the files live in production.
- Books: `scripts/prepare-pdf-books.py` downloads the four source PDFs listed in `content/pdf-source-manifest.json` from NYU Arabic Collections Online / Columbia University Libraries (mc.dlib.nyu.edu), verifies each by sha256, and splits them into parts under `app/books/` (needs `PyMuPDF==1.26.7` and `pikepdf==9.5.2`; the latter packs page dictionaries into object streams so the reader can open a part with a few range requests).
  It also rewrites `app/books.json`; the committed copy is the one production serves.
- Rights basis (from the manifest): NYU states it believes the materials are in the public domain and offers a takedown route. This is a belief statement, not a licence. Keep attribution and honour takedowns.

Run both before `wrangler deploy` so the deployed assets match production.

## Readable text books (OpenITI)

scripts/prepare-openiti-books.mjs downloads the curated texts in content/openiti-books.json (pinned commits, sha256-verified) and writes chunked JSON to app/v3/texts/ (gitignored). The deploy workflow runs it as a soft-failing step; with no output the books list stays hidden. Licence basis and caveats: see the PR that added it.
