param(
    [Parameter(Mandatory)][uri]$WebUrl,
    [Parameter(Mandatory)][uri]$ApiUrl,
    [Parameter(Mandatory)][string]$TestPdf,
    [Parameter(Mandatory)][string]$Question,
    [Parameter(Mandatory)][string]$ExpectedAnswer
)

$ErrorActionPreference = 'Stop'
$stage = 'HTTPS endpoints'
try {
    if ($WebUrl.Scheme -ne 'https' -or $ApiUrl.Scheme -ne 'https') { throw 'Use HTTPS URLs.' }
    $origin = $WebUrl.GetLeftPart([UriPartial]::Authority)
    $api = $ApiUrl.GetLeftPart([UriPartial]::Authority)
    $workspacePage = Invoke-WebRequest "$origin/workspace" -UseBasicParsing
    $health = Invoke-RestMethod "$api/health"
    if ($workspacePage.StatusCode -ne 200 -or $health.status -ne 'ok') { throw 'Health check failed.' }
    Write-Host "PASS $stage"
    $stage = 'CORS and secure authentication'
    $preflight = Invoke-WebRequest "$api/api/auth/login" -UseBasicParsing -Method Options -Headers @{
        Origin=$origin; 'Access-Control-Request-Method'='POST'; 'Access-Control-Request-Headers'='content-type'
    }
    if ($preflight.Headers['Access-Control-Allow-Origin'] -ne $origin -or
        $preflight.Headers['Access-Control-Allow-Credentials'] -ne 'true') { throw 'Unexpected CORS policy.' }
    $id = [Guid]::NewGuid().ToString('N')
    $credentials = @{ email="prod-smoke-$id@example.invalid"; password=[Guid]::NewGuid().ToString('N'); name='Production Smoke' }
    $body = $credentials | ConvertTo-Json -Compress
    $null = Invoke-RestMethod "$api/api/auth/register" -Method Post -ContentType 'application/json' -Body $body
    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $login = Invoke-RestMethod "$api/api/auth/login" -Method Post -ContentType 'application/json' -Body $body -WebSession $session
    $cookie = $session.Cookies.GetCookies([uri]"$api/api/auth/refresh")['refresh']
    if (!$login.accessToken -or !$cookie -or !$cookie.Secure -or !$cookie.HttpOnly) { throw 'Secure session cookie missing.' }
    Write-Host "PASS $stage"
    $stage = 'PDF indexing and cited SSE answer'
    $headers = @{Authorization="Bearer $($login.accessToken)"}
    $workspace = Invoke-RestMethod "$api/api/workspaces" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"name":"Production smoke"}'
    $workspaceUrl = "$api/api/workspaces/$($workspace.id)"
    $file = (Resolve-Path -LiteralPath $TestPdf).Path
    $document = curl.exe -fsS -H "Authorization: $($headers.Authorization)" -F "file=@$file;type=application/pdf" "$workspaceUrl/documents" | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$document.id) { throw 'Upload failed.' }
    $indexed = $false
    for ($i=0; $i -lt 90; $i++) {
        $entry = (Invoke-RestMethod "$workspaceUrl/documents" -Headers $headers) | Where-Object id -eq $document.id
        if ($entry.status -eq 'failed') { throw 'Indexing failed.' }
        if ($entry.status -eq 'indexed') { $indexed = $true; break }
        Start-Sleep -Seconds 2
    }
    if (!$indexed) { throw 'The PDF did not finish indexing.' }
    function Chat($Message) {
        $payload = @{message=$Message} | ConvertTo-Json -Compress
        $response = $payload | curl.exe -fsS --max-time 150 -H "Authorization: $($headers.Authorization)" -H 'Content-Type: application/json' -H 'Accept: text/event-stream' --data-binary '@-' "$workspaceUrl/chat"
        if ($LASTEXITCODE -ne 0) { throw 'Chat failed.' }
        foreach ($line in $response) {
            if ($line.StartsWith('event: ')) { $kind = $line.Substring(7) }
            if ($line.StartsWith('data: ')) { [pscustomobject]@{event=$kind; data=($line.Substring(6) | ConvertFrom-Json)} }
        }
    }
    $events = @(Chat $Question)
    $answer = ($events | Where-Object event -eq token).data.text -join ''
    $citations = ($events | Where-Object event -eq citations).data.citations
    if ($events[-1].event -ne 'done' -or $events[-1].data.tool -ne 'search_documents' -or
        $answer -notlike "*$ExpectedAnswer*" -or
        !($citations | Where-Object { $_.document_id -eq $document.id -and $_.chunk_id })) { throw 'Answer or citation did not match the fixture.' }
    Write-Host "PASS $stage"
    $stage = 'MCP calculator'
    $events = @(Chat 'What is 4821 multiplied by 37?')
    if ($events[-1].data.tool -ne 'calculate' -or (($events | Where-Object event -eq token).data.text -join '') -ne '178377') {
        throw 'Calculator did not return the expected result.'
    }
    Write-Host "PASS $stage"
    exit 0
} catch {
    Write-Host "FAIL $stage"
    exit 1
}
