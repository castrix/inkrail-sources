# Optional Windows novel sessions

TWKAN and WTR-LAB use Chromium by default. Windows x64 hosts can use WebView2 for manual verification and WTR-LAB account access in Inkrail Open 2.1 or later. These instructions build the viewer locally from this release. No browser profiles or prebuilt executables are included.

## Set up the viewer

1. Install the source in Inkrail. Close its browser sessions and stop Inkrail before replacing a helper.
2. Extract the matching **inkrail-sources** ZIP. Open PowerShell in the directory containing `package.json`. Use a Windows x64 PC with .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime.
3. Replace the example directory with the absolute path of the Inkrail **data** directory that contains `extensions`. To install for both sources, omit `-Source wtr-lab`.

```powershell
./src/windows/build.ps1 -DataDirectory 'C:\Inkrail\data' -Source wtr-lab
```

4. Restart Inkrail and select **Windows WebView2** in the source's browser setting. To switch back, select **Chromium**. Switching engines does not copy cookies or credentials.

The script downloads the pinned Microsoft compiler and WebView2 SDK from NuGet into `work/novel-native`. It verifies both downloads, checks the Microsoft signatures and compares all three output files with `novel-host.json` before installing them. The signed source checks the same hashes at launch. Upgrading preserves the profile in `extensions/state/<source>/browser-engines/novel/`. If verification fails, check that your source and helper come from the same release. Use Chromium until the correct helper is available.

## Sign in to WTR-LAB

Open **Source settings → WTR-LAB → Account**. Sign in on the PC or use the account form on a secure connection. The masked field in the viewer accepts an email sign-in link. The viewer sends it only to the WTR-LAB sign-in page and keeps the field outside verification screenshots. Only the tab you open for verification can be viewed remotely.

## Test without an account

Run these commands from the sources directory with Node.js 24. Omitting the data directory leaves the build in `work/novel-native` and does not install it. The fixture uses synthetic pages and a separate profile.

```powershell
npm ci
./src/windows/build.ps1
node tests/windows/novel-native.mjs work/novel-native
```
