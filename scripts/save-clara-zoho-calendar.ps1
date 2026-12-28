$ErrorActionPreference = 'Stop'
try {
    $inputGrant = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ArqOne\Clara-P2'
    $destination = Join-Path $directory 'zoho-calendar.xml'
    if (Test-Path -LiteralPath $destination) { exit 1 }
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    [pscustomobject]@{
        DataCenter = $inputGrant.dataCenter
        Client = [Management.Automation.PSCredential]::new($inputGrant.clientId, (ConvertTo-SecureString $inputGrant.clientSecret -AsPlainText -Force))
        RefreshToken = ConvertTo-SecureString $inputGrant.refreshToken -AsPlainText -Force
        Organizer = 'piero@arqonelabs.com'
        ScopesRequested = $inputGrant.scope
        ProductionCalendarUid = $inputGrant.productionCalendarUid
        QaCalendarUid = $inputGrant.qaCalendarUid
    } | Export-Clixml -LiteralPath $destination -NoClobber
    exit 0
} catch {
    exit 1
}
