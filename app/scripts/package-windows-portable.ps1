param(
  [Parameter(Mandatory)][string]$OutputDirectory,
  [ValidatePattern('\Apr[0-9]+-[0-9a-f]{8}\z')][string]$PreviewId
)

$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
$root = Split-Path -Parent $app
$version = (Get-Content -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
if (-not [semver]::TryParse($version, [ref]$null)) { throw 'Invalid Hiranoa version.' }

$releaseDir = Join-Path $app 'src-tauri/target/release'
$binary = Join-Path $releaseDir 'hiranoa.exe'
if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
  throw "Portable binary not found: $binary"
}

$name = "Hiranoa_${version}_x64-portable"
if ($PreviewId) { $name += "-$PreviewId" }
$archive = Join-Path $OutputDirectory "$name.zip"
$folder = New-Item -ItemType Directory -Path (Join-Path $OutputDirectory $name)
Copy-Item -LiteralPath $binary -Destination (Join-Path $folder.FullName 'Hiranoa.exe')
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $folder.FullName
$docs = New-Item -ItemType Directory -Path (Join-Path $folder.FullName 'docs')
Copy-Item -LiteralPath (Join-Path $root 'docs/manual') -Destination $docs.FullName -Recurse
$images = New-Item -ItemType Directory -Path (Join-Path $docs.FullName 'images')
Copy-Item -LiteralPath (Join-Path $root 'docs/images/hiranoa-logo-rounded.svg') -Destination $images.FullName

# Reuse the localized manual screenshots in the offline ZIP instead of bundling both GIFs.
foreach ($file in 'README.md', 'README.ja.md') {
  $readme = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $root $file)
  $readme = $readme -replace 'docs/images/hiranoa-reading-(en|ja)\.gif', 'docs/manual/$1/images/home.webp'
  Set-Content -LiteralPath (Join-Path $folder.FullName $file) -Value $readme -NoNewline -Encoding utf8
}

Compress-Archive -Path (Join-Path $folder.FullName '*') -DestinationPath $archive
& (Join-Path $app 'perf/check-windows-size.ps1') -ReleaseDir $releaseDir -Version $version -PortableZip $archive -PortableOnly:([bool]$PreviewId) | Write-Host
[pscustomobject]@{ Path = $archive; Version = $version }
