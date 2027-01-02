# Fanqie Novel (番茄小说)

Open **Browse → Sources → Fanqie Novel**. Paste a `https://fanqienovel.com/page/<book-id>` or `https://fanqienovel.com/reader/<chapter-id>` link in search. Both open the book directory. A numeric book ID also works. Choose the chapters to download on the book page.

Browse by popularity, recent updates or word count. Audience and publication status apply to browsing. Keyword search follows Fanqie's relevance order. If search requires verification, try the book link.

## Reading access

In **Browse → Extensions**, open Fanqie Novel's settings, choose **Chapter reader** and select **Save settings**.

| Mode | What Inkrail uses |
| --- | --- |
| **API first** (default) | Fanqie's web API, reader page and first-party mobile endpoint. No emulator starts. |
| **API + Android** | The same HTTP requests, then a locally paired guest reader for web previews that the Android app can open in full. Requires the [Android setup](android/README.md). |
| **Web** | The website reader page and any web session you opened. |

The app and the website have separate access rules. Signing in is optional for public pages. For web verification, use **Settings → Browser sessions → Fanqie Novel**, complete verification on Fanqie's own page, then resume the job. A mobile guest profile stays on Android. The mobile HTTP request sends public book and chapter IDs to Fanqie and accepts only verified, readable text. An empty response can occur even for a chapter available in the app.

For a web preview, the source checks the returned book and chapter IDs, title, opening text and full character count before it accepts an app result. It caches verified results under `<Inkrail data>/extensions/state/fanqie/chapters` and checks them against the reader page on reuse. Keep this directory private. No third-party chapter service is required.

If the source cannot verify a complete chapter, it pauses. A listed chapter or preview is never enough to mark the download complete. In Android mode, check the dedicated emulator for an unavailable chapter, an unexpected dialog or an incompatible layout before resuming. Use the default serial download setting with this mode. Long chapters and slow boots can exceed Inkrail's request timeout.

## Maintainers

Run `node node_modules/vitest/vitest.mjs run tests/fanqie.test.ts tests/fanqie-mobile.test.ts tests/fanqie-guest.test.ts`. Fixtures are synthetic and require no emulator. The library and reader use different font mappings in `text.ts`. Verify new fonts against rendered characters before changing these mappings. Preserve book and chapter IDs as decimal strings.
