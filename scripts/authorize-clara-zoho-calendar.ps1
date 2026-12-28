[CmdletBinding()]
param(
    [ValidateSet('com', 'eu', 'in', 'com.au', 'jp', 'ca', 'sa', 'ae')]
    [string]$DataCenter = 'com'
)

$ErrorActionPreference = 'Stop'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ArqOne\Clara-P2'
if (Test-Path -LiteralPath (Join-Path $directory 'zoho-calendar.xml')) {
    Write-Host 'A local grant already exists. Run verify-clara-zoho-calendar.ps1.'
    return
}

$node = (Get-Command node -CommandType Application).Source
& $node (Join-Path $PSScriptRoot 'clara-zoho-authorisation.mjs') $DataCenter
if ($LASTEXITCODE -ne 0) { throw 'The private authorisation session could not finish.' }
