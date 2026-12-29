# VORQEN: book discovery and offline reader for Android

## Get the APK
Push this folder to a GitHub repository. The "Build APK" action produces `vorqen-apk` under the run's Artifacts.
Or open it in Android Studio and run the `app` configuration. Requires Android 8.0+ with an up-to-date System WebView.
The APK is a debug build; a Play Store release needs your own signing key.

## Architecture
- `app/src/main/java`: Android shell (no third-party libraries). `Books` + `Transfer` + `DownloadService` (queue,
  pause/resume, retry, integrity check), PDF rendering,
  text to speech, import, backup.
- `app/src/main/assets/www/js`: `catalog.js`, `store.js` (IndexedDB), `epub.js`, `reader.js`, `views.js`, `motion.js`, `identify.js`.

## Download rules
- Project Gutenberg: only when `copyright` is false (public domain in the US; other countries differ).
- Internet Archive / Open Library: not lending or restricted, file not private, and an open licence,
  public-domain status or Open Library "public" access.
- Google Books: metadata only. VORQEN searches the open libraries for a lawful copy instead.
- VORQEN never opens provider websites. Lending and purchases are therefore not offered.
- DRM is never bypassed.

## Tests
`python3 tests/run.py` (interface, needs Playwright; catalogs and Android bridge mocked).
`javac -d out app/src/main/java/app/folio/reader/Transfer.java tests/java/TransferTest.java && java -cp out app.folio.reader.TransferTest`

## Verification status
The interface and the transfer engine pass these tests. The Android service, preview screen and PDF rendering
have not been tested on a device, and live catalogs have not been exercised by the tests.

## Device test checklist
1. Download a free EPUB; pause, resume, then turn the network off and on.
2. Airplane mode: open the book, close the app, reopen at the same place.
3. Import a PDF. Open a copyrighted book and check the "Free editions" search.
4. Read aloud, full screen, backup and restore, each theme, rotate.

## Not built yet
AI assistant, cloud sync, translated interface, MOBI/AZW. PDF has no text selection, highlights, search
or read aloud. Dictionary is English and online.

## VORQEN Admin (`admin/`)
A separate APK for the owner. It uploads books to the `shelf` release of this repository and lists them in `shelf.json`;
VORQEN reads that list. Sign in with a fine-grained GitHub token for this repository only (Contents: read and write).
No database or server. Everything on the shelf is public, so publish only books you may share. EPUB, PDF and TXT,
several at a time; ZIP and CSV import are not built.
