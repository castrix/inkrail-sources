# Inkrail sources

Installable sources for [Inkrail Open](https://github.com/castrix/inkrail-open). Each source has its own version and can be updated while Inkrail is running.

[v1.1.1 release notes](docs/releases/v1.1.1.md) · [Install a source](docs/importing.md) · [Source guide](docs/README.md) · [Write an extension](https://github.com/castrix/inkrail-open/blob/main/docs/extensions.md)

<img src="docs/images/browse.webp" width="238" alt="Browse by source in Inkrail"> <img src="docs/images/extensions.webp" width="238" alt="Installed and available Inkrail extensions"> <img src="docs/images/repositories.webp" width="238" alt="Manage a signed repository">

## Add this catalog

Open **Browse → Extensions → +**. Choose **Inkrail sources** or paste the repository index URL below. Check the SHA-256 publisher fingerprint, choose **Trust and add** and install individual extensions. Only install sources you trust. Their code runs on the host PC.

**Repository index**

```text
https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json
```

**Publisher fingerprint**

```text
cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436
```

## Public packages

| Source | Format | Where to start |
| --- | --- | --- |
| [MangaDex](packages/mangadex/README.md) | Manga | Choose a chapter language and content settings. |
| [Fanqie Novel (番茄小说)](packages/fanqie/README.md) | Novel | Paste a book or chapter link, or browse by popularity, update time or word count. |
| [TWKAN](docs/README.md#twkan) | Novel | Pick a chart, category or publication state. |
| [NovelPing](docs/README.md#novelping) | Novel | Combine genre, tag, language and chapter filters. |
| [WTR-LAB](packages/wtr-lab/README.md) | Novel | Explore rankings and the novel finder. |
| [Example Manga](packages/example-manga) | Demo | Try a synthetic gallery. |
| [Example Novel](packages/example-novel) | Demo | Read synthetic chapters. |

The public index changes when a signed catalog is published. Screenshots show an example installation.

## Test and verify

Use Node.js 24 or newer. The public verification command needs no signing key.

```sh
npm ci
npx playwright install chromium
npm test
npm run verify
npm run check:public
```

For your own catalog, start with an example package. Choose a stable source ID, update the manifest and implement its declared capabilities in `index.ts`. List approved sources explicitly in `public-packages.json`. Set `INKRAIL_SIGNING_KEY` to an Ed25519 private PEM file outside Git and `INKRAIL_RELEASE_BASE_URL` to your HTTPS release directory. Run `npm run build` to create a signed catalog under `dist/public/`.

The [maintainer guide](docs/importing.md#prepare-the-official-catalog) describes the extra checks for the official repository. Keep the private key separate from every artifact.

## License

Original source code is licensed under [MIT](LICENSE). Dependencies retain their own licenses. See [third-party notices](THIRD_PARTY.md).
