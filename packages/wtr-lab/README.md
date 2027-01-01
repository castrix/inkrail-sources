# WTR-LAB

This Inkrail protocol v1 source browses the public English [Novel Finder](https://wtr-lab.com/en/novel-finder). It supports title and author searches, native ordering, genre and tag inclusion or exclusion, publication status, chapter count, rating and review thresholds. Use the exact English name for a tag. The [site's search guide](https://wtr-lab.com/en/faq/9/master-the-advanced-search-complete-guide) describes its filters.

Paste a WTR-LAB novel or chapter link to open the novel. The stable source ID is the numeric ID in the public novel URL. Inkrail requests the table of contents in ranges of 100 and rejects partial or inconsistent results. The directory can include chapters that require verification or a different access level.

## Reading

Chromium is the default. On Windows x64, [install the optional WebView2 helper](../../src/windows/README.md) and select **Windows WebView2** to use the account controls in Inkrail Open 2.1 or later. Listing and title requests normally use HTTP. Chapters use the site's rendered reader and its usual language selection. If the selected translation needs an account, the adapter can use the site's free Web tab where available. It does not buy tickets, submit unlock requests or solve security checks. See [WTR-LAB's chapter access guide](https://wtr-lab.com/en/faq/2/chapter-unlock-system).

For account access, open **Source settings → WTR-LAB → Account**. Choose **Sign in on PC** to type directly into the WTR-LAB window or **Continue with email** on a secure connection. **Check sign-in** checks the account separately from chapter access. **Verify here** shows the same WebView2 control for a manual security check. Disconnect clears only the WTR-LAB WebView2 profile.

When Inkrail pauses a job for verification, open **Settings → Browser sessions → WTR-LAB** on the host. Complete any check on WTR-LAB, wait for the requested text to appear, close the window and resume the waiting job. The profile is private to the WTR-LAB source. Avoid sharing profile files, session data or credentials.

The source release contains adapter code and its manifest. User state, website content, browser profiles and Inkrail library data are excluded.
