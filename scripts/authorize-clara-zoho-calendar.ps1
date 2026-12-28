[CmdletBinding()]
param(
    [ValidateSet('com', 'eu', 'in', 'com.au', 'jp', 'ca', 'sa', 'ae')]
    [string]$DataCenter = 'com'
)

$ErrorActionPreference = 'Stop'
$scope = 'ZohoCalendar.calendar.READ,ZohoCalendar.freebusy.READ,ZohoCalendar.event.READ,ZohoCalendar.event.CREATE,ZohoCalendar.event.UPDATE,ZohoCalendar.event.DELETE'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ArqOne\Clara-P2'
$destination = Join-Path $directory 'zoho-calendar.xml'
if (Test-Path -LiteralPath $destination) {
    throw 'A local Calendar grant already exists. Verify it before generating another grant.'
}

function Unlock-InProcess([Security.SecureString]$Value) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

Write-Host 'Use the existing ArqOne CRM Self Client in the Zoho API Console for this data center.'
Write-Host 'Generate a short-lived code with these Calendar scopes. Do not copy it into chat.'
Write-Host $scope
$client = Get-Credential -Message 'Enter the existing Zoho Self Client ID as the username and its client secret as the password.'
if (-not $client) { throw 'Zoho authorization was cancelled.' }
$authorization = Read-Host 'Enter the newly generated authorization code' -AsSecureString
try {
    $tokens = Invoke-RestMethod -Method Post -Uri "https://accounts.zoho.$DataCenter/oauth/v2/token" -TimeoutSec 20 -MaximumRedirection 0 -ContentType 'application/x-www-form-urlencoded' -Body @{
        grant_type = 'authorization_code'
        client_id = $client.UserName
        client_secret = (Unlock-InProcess $client.Password)
        code = (Unlock-InProcess $authorization)
    }
} catch {
    throw 'Zoho did not accept the authorization exchange. Check the data center, client and code expiry.'
}
if (-not $tokens.refresh_token -or -not $tokens.access_token) {
    throw 'Zoho did not issue a renewable Calendar grant. Check the authorization code and requested scopes.'
}

# Export-Clixml protects SecureString and PSCredential with Windows DPAPI.
# Only the current Windows user on this computer can decrypt this grant.
if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory | Out-Null }
[pscustomobject]@{
    DataCenter = $DataCenter
    Client = $client
    RefreshToken = ConvertTo-SecureString $tokens.refresh_token -AsPlainText -Force
    Organizer = 'piero@arqonelabs.com'
    ScopesRequested = $scope
} | Export-Clixml -LiteralPath $destination -NoClobber
Remove-Variable tokens, authorization, client
Write-Host 'Calendar grant stored in the current Windows user profile for isolated acceptance.'
Write-Host 'No calendars, events, invitations, deploy settings or mail credentials were changed.'
