param(
  [Parameter(Mandatory)][string]$ReleaseDir,
  [Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][string]$PortableZip,
  [switch]$PortableOnly
)

$ErrorActionPreference = 'Stop'
$budget = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'size-budget.json') | ConvertFrom-Json).windowsX64
$paths = [ordered]@{
  executable = Join-Path $ReleaseDir 'hiranoa.exe'
  msi = Join-Path $ReleaseDir "bundle/msi/Hiranoa_${Version}_x64_en-US.msi"
  nsis = Join-Path $ReleaseDir "bundle/nsis/Hiranoa_${Version}_x64-setup.exe"
  portableZip = $PortableZip
}
foreach ($kind in $paths.Keys) {
  if ($PortableOnly -and $kind -in 'msi', 'nsis') { continue }
  $file = Get-Item -LiteralPath $paths[$kind]
  $limit = $budget.limits.$kind
  Write-Output "$($file.Name)  $($file.Length) B / $limit B"
  if ($file.Length -gt $limit) { throw "$($file.Name) exceeds the Windows x64 size limit." }
  if ($kind -eq 'executable' -and $file.Length -gt $budget.executableTargetBytes) {
    Write-Warning "$($file.Name) exceeds the 10 MB target. Review the size increase before release."
  }
}
