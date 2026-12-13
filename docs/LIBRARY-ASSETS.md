# Library assets (books reader)

The production Worker serves a PDF reader and 35 PDF parts that are not stored in git.

- pdf.js: `scripts/build/vendor-pdfjs.sh` copies pdfjs-dist 5.4.624 into `app/vendor/pdfjs/` and checks sha256 against the files live in production.
- Books: `scripts/data/prepare-pdf-books.py` downloads the four source PDFs listed in `content/pdf-source-manifest.json` from NYU Arabic Collections Online / Columbia University Libraries (mc.dlib.nyu.edu), verifies each by sha256, and splits them into parts under `app/books/` (needs `PyMuPDF==1.26.7` and `pikepdf==9.5.2`; the latter packs page dictionaries into object streams so the reader can open a part with a few range requests).
  It preserves the editorial fields from `app/books.json` and rewrites the parts from the exact generated files. Both deploy workflows verify file sizes, SHA-256 and page ranges rather than restoring stale part metadata.
- Rights basis (from the manifest): NYU states it believes the materials are in the public domain and offers a takedown route. This is a belief statement, not a licence. Keep attribution and honour takedowns.

Run both before `wrangler deploy` so the deployed assets match production.

## Readable text books (OpenITI)

scripts/data/prepare-openiti-books.mjs downloads the curated texts in content/openiti-books.json (pinned commits, sha256-verified) and writes chunked JSON to app/v3/texts/ (gitignored). The deploy workflow runs it as a soft-failing step and caches the output by manifest hash; with no output the books list stays hidden.

The curated set retains five labelled groups: الحديث والسنة، التفسير وعلوم القرآن، العقيدة، كتب السلف: الرجال والسير والرقائق، and كتب الشيعة الإمامية (its own section). The texts are classical works in the public domain; OpenITI's terms and copyright position are recorded in the manifest and linked from each book's reader page. The library is free and kept separate from the site's paid sections, per the owner's decision of 4 December 2026.

Roughly 250 MB of generated JSON. Workers static assets have no total size limit (100,000 files, 25 MiB per file on Workers Paid), so the shelf fits; the build-and-test and deploy job timeouts were raised to 45 minutes for it.

The Play reader uses the shared catalogs. Its manual deployment workflow refuses to publish an incomplete text build, reports library differences in check-only mode, and verifies document availability, catalog parity and a representative PDF byte range after any explicitly requested deployment. No Android build is required for a reader web-content refresh.
