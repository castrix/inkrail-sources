# Windows build for the optional, self-targeted Android reader. No downloaded
# app, machine-specific configuration or signing key belongs in this folder.
[CmdletBinding()]
param(
    [string]$SdkRoot = $env:ANDROID_HOME,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\..\..\work\fanqie-android\probe'),
    [switch]$Install
)
$ErrorActionPreference = 'Stop'

function Confirm-ReaderStep([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed ($LASTEXITCODE)" }
}
if (-not $SdkRoot) { throw 'Set ANDROID_HOME or pass -SdkRoot with your Android SDK directory.' }
$SdkRoot = (Resolve-Path -LiteralPath $SdkRoot).Path
$tools = Get-ChildItem -LiteralPath (Join-Path $SdkRoot 'build-tools') -Directory |
    Where-Object {
        (Test-Path -LiteralPath (Join-Path $_.FullName 'aapt.exe')) -and
        (Test-Path -LiteralPath (Join-Path $_.FullName 'd8.bat')) -and
        (Test-Path -LiteralPath (Join-Path $_.FullName 'apksigner.bat'))
    } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$platform = Get-ChildItem -LiteralPath (Join-Path $SdkRoot 'platforms') -Directory |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'android.jar') } |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $tools -or -not $platform) { throw 'Install Android SDK Build-Tools and an Android SDK platform.' }
$bt = $tools.FullName
$jar = Join-Path $platform.FullName 'android.jar'
$adb = Join-Path $SdkRoot 'platform-tools\adb.exe'
$previousJavaHome = $env:JAVA_HOME
$target = [IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($OutputDirectory)).FullName
if ($target.StartsWith($PSScriptRoot + '\', [StringComparison]::OrdinalIgnoreCase) -or $target -eq $PSScriptRoot) {
    throw 'Choose an output directory outside the helper source tree.'
}
Push-Location -LiteralPath $target
try {
    $env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe).Source)
    [void][IO.Directory]::CreateDirectory((Join-Path $target 'classes'))
    [void][IO.Directory]::CreateDirectory((Join-Path $target 'dex'))
    if (-not (Test-Path -LiteralPath 'probe.jks')) {
        # This key identifies a local debug build only. Never distribute it.
        keytool.exe -genkeypair -keystore probe.jks -storepass android -alias probe -keypass android -dname 'CN=Inkrail Emulator Test' -keyalg RSA -keysize 2048 -validity 7200
        Confirm-ReaderStep 'Creating debug key'
    }
    javac.exe -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath $jar -d classes (Join-Path $PSScriptRoot 'Read.java')
    Confirm-ReaderStep 'Compiling reader'
    jar.exe cf classes.jar -C classes .
    Confirm-ReaderStep 'Packaging classes'
    & "$bt\d8.bat" --min-api 26 --lib $jar --output dex classes.jar
    Confirm-ReaderStep 'Converting to DEX'
    & "$bt\aapt.exe" package -f -M (Join-Path $PSScriptRoot 'AndroidManifest.xml') -I $jar -F unsigned.apk
    Confirm-ReaderStep 'Packaging Android manifest'
    Push-Location -LiteralPath dex
    try {
        & "$bt\aapt.exe" add -f ..\unsigned.apk classes.dex
        Confirm-ReaderStep 'Adding DEX'
    } finally { Pop-Location }
    & "$bt\zipalign.exe" -f 4 unsigned.apk aligned.apk
    Confirm-ReaderStep 'Aligning APK'
    & "$bt\apksigner.bat" sign --ks probe.jks --ks-pass pass:android --key-pass pass:android --out probe.apk aligned.apk
    Confirm-ReaderStep 'Signing APK'
    & "$bt\apksigner.bat" verify probe.apk
    Confirm-ReaderStep 'Verifying APK'
    Write-Output (Join-Path $target 'probe.apk')
    if ($Install) {
        $avd = & $adb -s emulator-5560 emu avd name
        Confirm-ReaderStep 'Checking emulator'
        if (($avd | Select-Object -First 1) -ne 'InkrailFanqie') { throw 'Expected InkrailFanqie on emulator-5560.' }
        & $adb -s emulator-5560 install -r --no-streaming probe.apk
        Confirm-ReaderStep 'Installing reader'
    }
} finally {
    Pop-Location
    $env:JAVA_HOME = $previousJavaHome
}
