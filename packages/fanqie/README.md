# Fanqie Novel (番茄小说)

Open **Sources → Fanqie Novel** and paste a `https://fanqienovel.com/page/<book-id>` or `https://fanqienovel.com/reader/<chapter-id>` link in the search field. Both open the full book directory. A numeric book ID also works. Choose the chapters you want to download from the book page.

Browse by popularity, recent updates or word count. Audience and publication status apply to browsing. Keyword search uses Fanqie's own relevance order and may require site verification. If search is blocked, use a direct link.

## Reading access

Fanqie can list a chapter in the directory while showing only an excerpt on the web. The source checks the book and chapter IDs, access flag and text length. A locked chapter pauses the job for access. Inkrail does not store the excerpt as a completed chapter.

For a verification challenge or an account with web reading access, use **Session** on the source page or **Settings → Browser sessions → Fanqie Novel**. Complete verification or sign in on Fanqie's page, then retry the search or resume the job. The source uses a separate Chromium profile. No credentials belong in extension settings.

Free access in the official mobile app does not imply free web access. Fanqie may require SVIP for web reading. If the website still shows a preview, select only chapters you can open in full.

## Maintainers

Run `node node_modules/vitest/vitest.mjs run tests/fanqie.test.ts`. Fixtures are synthetic. The library and reader use different private-use font mappings in `text.ts`. If the site changes a font, verify its rendered characters and update the corresponding table before accepting the new font. Keep book and chapter IDs as strings throughout.
