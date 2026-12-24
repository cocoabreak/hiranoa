param(
  [Parameter(Mandatory = $true)][string]$RunDirectory,
  [Parameter(Mandatory = $true)][string]$ProfileDirectory,
  [Parameter(Mandatory = $true)][string]$AppDataDirectory,
  [switch]$IncludeStoreIdentity
)

$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'windows-job-host.cs')
$lease = [PerformanceJobHost]::OpenWorkspaceAndHold(
  $RunDirectory,
  $ProfileDirectory,
  $AppDataDirectory)
try {
  if ($IncludeStoreIdentity) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    try {
      $identity = [PerformanceJobHost]::DescribeAppData($lease)
    } catch {
      # The caller rejects a missing identity before launch and releases the lease normally.
      $identity = $null
    }
    [Console]::WriteLine((@{leased=$true; identity=$identity} | ConvertTo-Json -Compress -Depth 4))
  } else {
    Write-Output '{"leased":true}'
  }
  [Console]::Out.Flush()
  [Console]::In.ReadLine() | Out-Null
} finally {
  $lease.Dispose()
}
