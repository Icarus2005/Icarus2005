[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ArqOne\Clara-P2'
$path = Join-Path $directory 'zoho-calendar.xml'
if (-not (Test-Path -LiteralPath $path)) { throw 'The owner has not stored a local Zoho Calendar grant.' }
$grant = Import-Clixml -LiteralPath $path
if ($grant.Organizer -ne 'piero@arqonelabs.com') { throw 'The local grant is for an unexpected calendar owner.' }

$runner = New-Object System.Diagnostics.ProcessStartInfo
$runner.FileName = (Get-Command node -CommandType Application).Source
$runner.WorkingDirectory = (Split-Path -Parent $PSScriptRoot)
$probe = Join-Path $PSScriptRoot 'verify-clara-zoho-calendar.ts'
$runner.Arguments = '--import tsx "' + $probe + '"'
$runner.UseShellExecute = $false
try {
    # Set credentials only on the child process. The caller's terminal never inherits them.
    $runner.EnvironmentVariables['P2_QA_ZOHO_DC'] = $grant.DataCenter
    $runner.EnvironmentVariables['P2_QA_ZOHO_CLIENT_ID'] = $grant.Client.UserName
    $runner.EnvironmentVariables['P2_QA_ZOHO_SECRET'] = $grant.Client.GetNetworkCredential().Password
    $runner.EnvironmentVariables['P2_QA_ZOHO_REFRESH'] = [System.Net.NetworkCredential]::new('', $grant.RefreshToken).Password
    $process = [System.Diagnostics.Process]::Start($runner)
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw 'Calendar verification did not pass.' }
} finally {
    foreach ($key in 'P2_QA_ZOHO_DC', 'P2_QA_ZOHO_CLIENT_ID', 'P2_QA_ZOHO_SECRET', 'P2_QA_ZOHO_REFRESH') {
        $runner.EnvironmentVariables.Remove($key)
    }
    if ($process) { $process.Dispose() }
    Remove-Variable grant
}
