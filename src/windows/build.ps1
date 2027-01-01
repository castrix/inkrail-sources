# Build the optional Windows reader from the two C# files in this checkout.
# The published companion checks the same three file hashes before each launch.
[CmdletBinding()]
param(
  [string]$Output = (Join-Path $PSScriptRoot '../../work/novel-native'),
  [string]$DataDirectory,
  [ValidateSet('twkan', 'wtr-lab')][string[]]$Source = @('twkan', 'wtr-lab')
)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT') {
  throw 'The optional novel helper requires Windows x64.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stage = [IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($Output)).FullName
$cache = [IO.Directory]::CreateDirectory((Join-Path $stage 'packages')).FullName

function Get-InkrailBuildPackage([string]$Id, [string]$Version, [string]$Hash) {
  $name = "$Id.$Version.nupkg"
  $path = Join-Path $cache $name
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/$Id/$Version/$name" -OutFile $path
  }
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $Hash) {
    throw "Checksum mismatch for $name. Remove the cached file before trying again."
  }
  $target = Join-Path $cache ([guid]::NewGuid().ToString('N'))
  [IO.Compression.ZipFile]::ExtractToDirectory($path, $target)
  return $target
}

$tools = Get-InkrailBuildPackage 'microsoft.net.compilers.toolset' '4.14.0' '941A9CF3EA618D88D01A3DD6B1A45A06BCF07716A9F81CE4031CAA3EDD24A845'
$sdk = Get-InkrailBuildPackage 'microsoft.web.webview2' '1.0.4402.50' 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
$compiler = Join-Path $tools 'tasks/net472/csc.exe'
$core = Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.Core.dll'
$loader = Join-Path $sdk 'runtimes/win-x64/native/WebView2Loader.dll'
foreach ($file in @($compiler, $core, $loader)) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw "Invalid Microsoft signature for $file"
  }
}
Copy-Item -LiteralPath $core, $loader -Destination $stage -Force
$exe = Join-Path $stage 'Inkrail.Novel.v2.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /deterministic+ /utf8output /codepage:65001 "/pathmap:$PSScriptRoot=/_/" /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll "/r:$core" "/out:$exe" (Join-Path $PSScriptRoot 'NovelSurface.cs') (Join-Path $PSScriptRoot 'NovelViewer.cs')
if ($LASTEXITCODE -ne 0) { throw 'Novel helper build failed.' }
$pins = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'novel-host.json') -Raw | ConvertFrom-Json
$files = @('Inkrail.Novel.v2.exe', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll')
foreach ($name in $files) {
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $stage $name)).Hash
  if ($hash -ne $pins.$name) { throw "Unexpected SHA-256 for $name ($hash). No helper was installed." }
}
Write-Output "Verified Windows helper in $stage"
if ($DataDirectory) {
  $data = (Resolve-Path -LiteralPath $DataDirectory).Path
  foreach ($id in $Source) {
    $target = Join-Path $data "extensions/state/$id/browser-engines/novel"
    [IO.Directory]::CreateDirectory($target) | Out-Null
    foreach ($name in $files) {
      Copy-Item -LiteralPath (Join-Path $stage $name) -Destination $target -Force
    }
    Write-Output "Installed the helper for $id in $target"
  }
}
