[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ArqOne\Clara-P2'
$path = Join-Path $directory 'zoho-calendar.xml'
if (-not (Test-Path -LiteralPath $path)) { throw 'The owner has not stored a local Zoho Calendar grant.' }
$grant = Import-Clixml -LiteralPath $path
if ($grant.Organizer -ne 'piero@arqonelabs.com') { throw 'The local grant is for an unexpected calendar owner.' }
$env:P2_QA_ZOHO_DC = $grant.DataCenter
$env:P2_QA_ZOHO_CLIENT_ID = $grant.Client.UserName
$env:P2_QA_ZOHO_SECRET = $grant.Client.GetNetworkCredential().Password
$env:P2_QA_ZOHO_REFRESH = [System.Net.NetworkCredential]::new('', $grant.RefreshToken).Password
try {
    node --import tsx (Join-Path $PSScriptRoot 'verify-clara-zoho-calendar.ts')
    if ($LASTEXITCODE -ne 0) { throw 'Calendar verification did not pass.' }
} finally {
    Remove-Item Env:P2_QA_ZOHO_DC, Env:P2_QA_ZOHO_CLIENT_ID, Env:P2_QA_ZOHO_SECRET, Env:P2_QA_ZOHO_REFRESH
    Remove-Variable grant
}
