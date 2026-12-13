# Install and update Inkrail sources

1. Sign in as the owner and open **Browse → Extensions → +** in Inkrail Open.
2. Choose **Inkrail sources** or paste the index address below and select **Add**.
3. Check the publisher fingerprint and confirm **Trust and add**. A signed index identifies the publisher and binds each package to a checksum. Its code runs with the host’s permissions.
4. Return to **Extensions**. Select **Install** beside a source, then open it under **Sources**. You can install and update sources while the app is running.

<img src="images/repositories.webp" width="238" alt="Repository management"> <img src="images/extensions.webp" width="238" alt="Installing individual packages">

## Index URL

```text
https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json
```

## Publisher fingerprint

```text
cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436
```

## Check for updates

Use **Update** next to the repository or **Update all** to refresh the listings. Apply package updates in **Browse → Extensions**. **Delete** removes the repository connection. Installed sources, settings and saved books remain available.

If the publisher differs from the one recorded at installation, stop and verify the key. An earlier locally signed copy cannot receive updates from a different publisher under the same source ID. Back up your data before changing a local installation. Never replace a trusted fingerprint to dismiss a warning.

If a source is missing after installation, check language and visibility filters. For site-specific access, see the [source guide](README.md).

## Prepare the official catalog

Run these commands from a clean checkout using the same trusted Ed25519 publisher key. Store the private PEM outside tracked files. Set `INKRAIL_SIGNING_KEY` to its path and `INKRAIL_RELEASE_BASE_URL` to `https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/`.

```sh
npm ci
npx playwright install chromium
npm test
npm run build
npm run prepare:catalog
npm run verify
npm run check:public
```

`prepare:catalog` validates the existing publisher pin, index signature, public allowlist, manifest contents, URLs and package hashes before copying anything to `repository/`. It rejects a new bundle that would replace an existing version. Increment the package version for each changed bundle. Retain previously released files for existing clients.

Review the staged public files and verify again from a clean checkout. Run `node scripts/package-release.mjs` to create the catalog ZIP, source ZIP and SHA-256 checksums in `work/release/` without using a signing key.

Publishing to `main` updates the live repository index. A matching version tag such as `v0.2.0` triggers the GitHub release after tests and signature verification pass. Put release notes in `docs/releases/<tag>.md` before tagging.
