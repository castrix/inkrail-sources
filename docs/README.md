# Inkrail source guide

Use [installation and trust](importing.md) to connect this catalog to Inkrail. Installed packages appear in **Browse → Extensions**. Open their catalogs from **Browse → Sources**.

<img src="images/browse.webp" width="238" alt="Browse with pinned sources"> <img src="images/extensions.webp" width="238" alt="Available and installed extensions">

## Fanqie Novel (番茄小说)

Paste a Fanqie book or reader link into search to open the chapter list. Choose a [reading mode](../packages/fanqie/README.md#reading-access) to use Fanqie's reading endpoints, an optional local Android guest profile or a web session. A preview alone never counts as a full chapter.

## TWKAN

The first view opens on the weekly chart. Change the chart, category or publication state. A keyword search follows the site’s relevance order, with category and state filters applied to each result page. Enable Chinese in the Browse language selector if the source is hidden.

TWKAN and WTR-LAB start with Chromium. For separate Windows profiles and WTR-LAB account controls, follow the [optional WebView2 setup](../src/windows/README.md).

## NovelPing

Start with recent updates. Combine included and excluded genres with publication state, language, chapter count, author or tag filters. Choose a sort order before loading more results.

## WTR-LAB

Start with the weekly ranking. The novel finder offers chapter and rating thresholds, publication status, genre and tag filters and sort direction. See the [WTR-LAB guide](../packages/wtr-lab/README.md) for translation and access limits.

## MangaDex

Choose languages and content preferences in the [MangaDex settings](../packages/mangadex/README.md). Open the chapter index to read or download. A saved chaptered manga has a one-time **Sync now** action and a separate **Daily sync** schedule.

## Browser access

Sources that declare browser support appear automatically in **Settings → Browser sessions** and in the source’s own settings. Install browser support on the host, open the source’s window and complete any required verification. Once it is ready, close the window. The host keeps a separate profile for that source. Select **Resume waiting** to retry paused downloads.

A source can require renewed verification or limit what is available in a web browser. See [host settings](https://github.com/castrix/inkrail-open/blob/main/docs/hosting.md) for local and remote browser controls.

## Source development

Start with [Example Manga](../packages/example-manga) or [Example Novel](../packages/example-novel). These provide synthetic test data. The [protocol guide](https://github.com/castrix/inkrail-open/blob/main/docs/extensions.md) describes source methods, validated results, browser sessions and package trust.

## DNS settings
Cloudflare DNS-over-HTTPS is enabled by default for source requests. Set `SCRAPER_DNS_ENABLED=false` to use system DNS, or set `SCRAPER_DNS_SERVERS=1.1.1.1,1.0.0.1` to choose comma-separated resolver IPs. Custom resolvers must support HTTPS `/dns-query` with the Cloudflare-compatible JSON API and a valid certificate for their IP address. Ordinary UDP DNS servers are not supported by this setting.

Inkrail Open exposes these options under **Advanced settings** in first-run setup and the tray **Settings** window. Save and restart to apply changes. Source extensions inherit these settings. Core repository downloads also use the override. No Windows or router DNS settings are changed. HTTPS remains encrypted end to end. Resolver failures are reported without silently falling back to system DNS. The resolver currently requires IPv4 answers (A records).

For standalone source runners, set these environment variables before starting the process. Install the updated MangaDex/TWKAN package to receive DNS support in existing installations.
