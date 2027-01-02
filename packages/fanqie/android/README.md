# Optional Android guest reader

Use this when Fanqie's website stops at a preview but the official app offers full reading and text selection. **API first** works without this setup. **API + Android** needs the host PC, a local Android SDK and a dedicated emulator. Nothing needs to be installed on the phone that opens Inkrail.

The helper is a small self-targeted Android instrumentation APK. It opens a chapter by its official app link, selects visible text, reads the app's copy preview and returns to the reader. It checks the foreground app and uses in-memory screen pixels to locate lines and selection handles. It never chooses a share destination. It has no network, storage or clipboard permissions. The app keeps its own guest profile. Do not copy guest tokens, Android identifiers, cookies or keys into the extension.

## Prepare the guest profile

The following configuration was tested on Windows with JDK 17, Android SDK Platform-Tools, Build-Tools 36, an Android SDK platform for compilation, and the Android 15 Google Play x86_64 system image with ARM64 support. Hardware acceleration must be available. The helper checks the specific Fanqie build because view IDs and selection controls vary between releases.

1. In Android Studio's Device Manager, create a separate Android 15 virtual device named `InkrailFanqie`. For optional on-demand startup, put its files in the layout below before creating it. Use a 720 × 1280 display, 280 dpi and at least 2304 MB of RAM.
2. Start this device on console port 5560. Check its name before performing any other device commands. In PowerShell, with `ANDROID_HOME` set to your SDK, use a separate terminal for the emulator.

   ```powershell
   & "$env:ANDROID_HOME\emulator\emulator.exe" -avd InkrailFanqie -port 5560 -gpu swiftshader
   ```

   ```powershell
   $adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
   $name = & $adb -s emulator-5560 emu avd name
   if (($name | Select-Object -First 1) -ne 'InkrailFanqie') { throw 'Wrong emulator' }
   & $adb -s emulator-5560 shell wm size 1080x2160
   ```
3. Install a trusted, publisher-signed copy of **番茄免费小说** (`com.dragon.read`, 7.5.1.32, ARM64) in this emulator. The Inkrail repository does not supply the app. Open the app normally, review its notices, continue as a guest and close any optional prompts yourself. Confirm that the app can read the chapter. Keep other accounts and apps off this device.
4. In Fanqie's reader settings use the default beige paper, 16 sp text, compact line and paragraph spacing (**间距设置 → 行段间距 → 小**) and no page animation (**翻页 → 无动画**). Use paged reading. Check that long-pressing text offers **复制**. Return to the reader without sharing.
5. From the root of the Inkrail sources checkout, run the following command in PowerShell. It builds and verifies the helper, then installs it only on the named emulator. Omit `-Install` for a build-only test. The local debug key and APK are written under the ignored `work/fanqie-android/probe` directory.

   ```powershell
   .\packages\fanqie\android\build.ps1 -SdkRoot $env:ANDROID_HOME -Install
   ```
6. In the Inkrail data directory, create `extensions/state/fanqie/android-sdk.txt` with the absolute path to this local SDK on one line. Choose **API + Android** under **Fanqie Novel → Chapter reader** in your extension settings. With this file alone, the source only uses an already running emulator.

## Optional on-demand startup

For automatic startup, use a dedicated folder containing three siblings. Set the corresponding Android environment variables in the terminal where you create and prepare the virtual device.

| Directory | Environment |
| --- | --- |
| `sdk` | `ANDROID_HOME` |
| `avd` | `ANDROID_AVD_HOME` |
| `emulator-home` | `ANDROID_USER_HOME` and `ANDROID_EMULATOR_HOME` |

The file `avd/InkrailFanqie.ini` must point to this virtual device and contain `target=android-35`. Start the emulator with the same hardware and graphics options used in [device.ts](../device.ts). After setup, go to Android's home screen and ensure there are no pending prompts. Save a snapshot with the following commands.

```powershell
$name = & $adb -s emulator-5560 emu avd name
if (($name | Select-Object -First 1) -ne 'InkrailFanqie') { throw 'Wrong emulator' }
& $adb -s emulator-5560 emu avd snapshot save InkrailReady
& $adb -s emulator-5560 emu avd snapshot list
```

Confirm `InkrailReady` is listed. Create `android-quickboot.txt` alongside `android-sdk.txt` with the single line `InkrailFanqie`. The source can now start that profile in the background when needed. It requests shutdown after two idle minutes only for an emulator it started. Remove the quick boot marker to return to manual startup.

## If a job pauses

The source requires a matching title, public opening and exact chapter length. A dialog, missing copy action, unrecognized layout, unsupported app version or slow boot can interrupt a read. Open the dedicated emulator, check normal guest reading and close any optional prompts. Refresh the snapshot after changing the app, helper or reader settings. Then resume the job. Keep source rate limiting enabled so chapters run one at a time.

If the app itself cannot open the complete chapter, this mode cannot supply it. Choose **Web** for web-only reading or **API first** to disable emulator access.
