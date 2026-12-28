# Folio: book discovery and offline reader for Android

## Get the APK
Push this folder to a GitHub repository. The "Build APK" action produces `folio-apk` under the run's Artifacts.
Or open it in Android Studio and run the `app` configuration. Requires Android 8.0+ with an up-to-date System WebView.
The APK is a debug build; a Play Store release needs your own signing key.

## Architecture
- `app/src/main/java`: Android shell (no third-party libraries). Downloads (DownloadManager), PDF rendering,
  text to speech, file import, backup files, full screen.
- `app/src/main/assets/www/js`: `catalog.js` (providers and download rules), `store.js` (IndexedDB),
  `epub.js` (EPUB/TXT), `reader.js`, `views.js` (screens).

## Download rules
- Project Gutenberg: only when `copyright` is false (public domain in the US; other countries differ).
- Internet Archive / Open Library: not lending or restricted, file not private, and an open licence,
  public-domain status or Open Library "public" access.
- Google Books: links out; no direct download.
- DRM is never bypassed.

## Tests
`python3 tests/run.py` (needs Playwright). Catalogs and the Android bridge are mocked.

## Verification status
Interface logic passes the browser tests. The APK has not been compiled or run, and live catalogs have not been called.

## Device test checklist
1. Search, then download a Gutenberg EPUB.
2. Turn on airplane mode, open it, close the app, reopen: same place.
3. Start a large download, drop the network, restore it: it resumes.
4. Import a PDF: pages render, page position is remembered.
5. Read aloud, full screen, backup and restore, rotate, try a tablet.

## Not included
AI assistant, account sync, MOBI/AZW. PDF has no text selection, highlights, search or read aloud.
Dictionary is English and needs a connection.
