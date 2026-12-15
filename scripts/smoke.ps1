param([switch]$UseRunningStack, [switch]$SkipLiveProviders)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compose = @('compose', '-f', (Join-Path $root 'infra/docker-compose.yml'))
$api = 'http://localhost:4000'
$run = [Guid]::NewGuid().ToString('N')
$fixture = Join-Path ([IO.Path]::GetTempPath()) "intellisearch-smoke-$run"
$question = 'What is the emergency evacuation code for Project Auroral?'
$unknown = "I don't know based on the available information."
$script:stage = 'setup'
$script:liveFailures = 0

function Check($Name, [scriptblock]$Action) {
    $script:stage = $Name
    & $Action
    Write-Host "PASS $Name"
}

function Assert($Condition, $Message) {
    if (!$Condition) { throw $Message }
}

function CheckLive($Name, [scriptblock]$Action) {
    try { Check $Name $Action }
    catch {
        $script:liveFailures++
        $reason = if ($_.Exception.Response) { "HTTP $([int]$_.Exception.Response.StatusCode)" } else { $_.Exception.Message }
        Write-Host "FAIL $Name - $reason"
    }
}

function Compose {
    & docker @compose @args
    if ($LASTEXITCODE -ne 0) { throw "Compose failed with exit code $LASTEXITCODE." }
}

function Api($Method, $Path, $Body, $Token, $Session) {
    $options = @{ Method = $Method; Uri = "$api$Path"; TimeoutSec = 100 }
    if ($Method -eq 'Post' -and $null -eq $Body) { $Body = @{} }
    if ($null -ne $Body) {
        $options.Body = $Body | ConvertTo-Json -Compress
        $options.ContentType = 'application/json'
    }
    if ($Token) { $options.Headers = @{ Authorization = "Bearer $Token" } }
    if ($Session) { $options.WebSession = $Session }
    Invoke-RestMethod @options
}

function ExpectStatus($Status, [scriptblock]$Action) {
    try { & $Action | Out-Null }
    catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq $Status) { return }
        throw
    }
    throw "Expected HTTP $Status."
}

function WaitReady($Name, [scriptblock]$Probe) {
    for ($i=0; $i -lt 20; $i++) {
        try { if (& $Probe) { return } } catch { }
        Start-Sleep -Seconds 1
    }
    throw "$Name did not become ready."
}

function ChatEvents($Workspace, $Message) {
    $body = Join-Path $fixture 'question.json'
    [IO.File]::WriteAllText($body, (@{message=$Message} | ConvertTo-Json -Compress))
    $uri = "$api/api/workspaces/$Workspace/chat"
    $options = @('--silent','--show-error','--fail','--no-buffer','--max-time','150',
        '-H',"Authorization: Bearer $script:token",'-H','Accept: text/event-stream',
        '-H','Content-Type: application/json','--data-binary',"@$body")
    $lines = curl.exe @options $uri
    Assert ($LASTEXITCODE -eq 0) 'The SSE request failed.'
    foreach ($line in $lines) {
        if ($line.StartsWith('event: ')) { $event = $line.Substring(7) }
        if ($line.StartsWith('data: ')) {
            [pscustomobject]@{ event=$event; data=($line.Substring(6) | ConvertFrom-Json) }
        }
    }
}

function Upload($Name, $Mime, $Status) {
    $file = Join-Path $fixture $Name
    $uri = "$api/api/workspaces/$script:workspace/documents"
    $result = curl.exe -sS --max-time 70 --write-out '\n%{http_code}' -H "Authorization: Bearer $script:token" -F "file=@$file;type=$Mime" $uri
    Assert ($LASTEXITCODE -eq 0 -and $result[-1] -eq "$Status") "Upload of $Name did not return HTTP $Status."
    if ($Status -eq 202) { $result[0] | ConvertFrom-Json }
}

try {
    New-Item -ItemType Directory -Path $fixture | Out-Null
    if ($SkipLiveProviders -and $UseRunningStack) {
        throw 'Use a smoke-managed stack when skipping provider calls so credentials can be disabled in the test container.'
    }
    if ($SkipLiveProviders) {
        $override = Join-Path $fixture 'no-providers.yml'
        @'
services:
  rag-engine:
    environment:
      GROQ_API_KEY: ""
      GEMINI_API_KEY: ""
      OPENROUTER_API_KEY: ""
'@ | Set-Content -LiteralPath $override
        $compose += @('-f', $override)
        $restoreStack = $true
    }
    Check 'Phase 0: containers, HTTP health and pgvector' {
        if (!$UseRunningStack) { Compose up --build -d | Out-Null }
        $running = @(Compose ps --status running --services)
        foreach ($name in @('gateway', 'web', 'rag-engine', 'postgres', 'knowledge-base-server', 'calculator-server')) {
            Assert ($name -in $running) "$name is not running."
        }
        WaitReady 'Gateway' { (Api Get '/health').status -eq 'ok' }
        WaitReady 'Web app' { (Invoke-WebRequest 'http://localhost:3000/' -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 }
        WaitReady 'RAG engine on the Compose network' {
            $probe = @'
from urllib.request import urlopen
try:
    print(urlopen("http://rag-engine:8000/health", timeout=2).status)
except OSError:
    print("starting")
'@
            ($probe | docker @compose exec -T rag-engine python -) -eq '200'
        }
        $ext = Compose exec -T postgres psql -w -U postgres -d intellisearch -At -v ON_ERROR_STOP=1 -c "SELECT extname FROM pg_extension WHERE extname='vector';"
        Assert ($ext -eq 'vector') 'pgvector is missing.'
        $logs = Compose logs --no-color --tail 30 web gateway rag-engine
        Assert (!($logs | Select-String 'Traceback|Application startup failed|EADDRINUSE')) 'Startup logs contain errors.'
    }

    $email = "smoke-$run@example.invalid"
    $password = [Guid]::NewGuid().ToString('N')
    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    Check 'Phase 1: registration, login, refresh, profile and workspace ownership' {
        $account = @{email=$email; password=$password; name='Smoke Test'}
        Api Post '/api/auth/register' $account | Out-Null
        ExpectStatus 409 { Api Post '/api/auth/register' $account }
        ExpectStatus 401 { Api Post '/api/auth/login' @{email=$email; password='Bad password'} }
        $script:token = (Api Post '/api/auth/login' $account $null $session).accessToken
        Assert ($script:token.Length -gt 0) 'Login did not issue a token.'
        Assert ((Api Post '/api/auth/refresh' $null $null $session).accessToken) 'Refresh did not issue a token.'
        ExpectStatus 401 { Api Get '/api/auth/me' }
        Assert ((Api Get '/api/auth/me' $null $script:token).email -eq $email) 'Profile does not match.'
        $script:workspace = (Api Post '/api/workspaces' @{name="Smoke $run"} $script:token).id
        $script:empty = (Api Post '/api/workspaces' @{name='Empty workspace'} $script:token).id
        Assert ($script:workspace -in @(Api Get '/api/workspaces' $null $script:token).id) 'Workspace is missing.'
        $other = @{email="other-$email"; password=$password; name='Other User'}
        Api Post '/api/auth/register' $other | Out-Null
        $script:otherToken = (Api Post '/api/auth/login' $other).accessToken
        ExpectStatus 404 { Api Get "/api/workspaces/$script:workspace/documents" $null $otherToken }
        ExpectStatus 404 { Api Post "/api/workspaces/$script:workspace/chat" @{message=$question} $otherToken }
    }

    Check 'Phase 2: validated PDF, DOCX, TXT and MD uploads' {
        $fixtures = (Get-Content (Join-Path $PSScriptRoot 'smoke-fixtures.py') -Raw | docker @compose exec -T rag-engine python -) | ConvertFrom-Json
        Assert ($LASTEXITCODE -eq 0 -and $fixtures.pdf -and $fixtures.docx) 'Fixture generation failed.'
        [IO.File]::WriteAllBytes((Join-Path $fixture 'fact.pdf'), [Convert]::FromBase64String($fixtures.pdf))
        [IO.File]::WriteAllBytes((Join-Path $fixture 'office.docx'), [Convert]::FromBase64String($fixtures.docx))
        [IO.File]::WriteAllText((Join-Path $fixture 'plants.txt'), 'The greenhouse contains oregano and violet seedlings.')
        [IO.File]::WriteAllText((Join-Path $fixture 'coffee.md'), '# Coffee schedule')
        [IO.File]::WriteAllText((Join-Path $fixture 'bad.pdf'), 'invalid PDF input')
        [IO.File]::WriteAllText((Join-Path $fixture 'bad.exe'), 'unsupported extension')
        $large = [IO.File]::OpenWrite((Join-Path $fixture 'large.txt'))
        try { $large.SetLength(21MB) } finally { $large.Dispose() }
        $script:pdf = (Upload 'fact.pdf' 'application/pdf' 202).id
        $script:ids = @(
            $script:pdf
            (Upload 'office.docx' 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' 202).id
            (Upload 'plants.txt' 'text/plain' 202).id
            (Upload 'coffee.md' 'text/markdown' 202).id
        )
        Upload 'bad.pdf' 'application/pdf' 422
        Upload 'bad.exe' 'application/octet-stream' 415
        Upload 'large.txt' 'text/plain' 413
    }

    Check 'Phase 2: indexed status and stored 384-dimensional vectors' {
        $ready = $false
        for ($i=0; $i -lt 180; $i++) {
            $documents = (Api Get "/api/workspaces/$script:workspace/documents" $null $script:token)
            Assert (!($documents | Where-Object status -eq 'failed')) 'A document failed indexing.'
            if (@($documents | Where-Object status -eq 'indexed').Count -eq 4) {
                $ready = $true
                break
            }
            Start-Sleep -Seconds 2
        }
        Assert $ready 'The four fixtures did not finish indexing.'
        $ids = ($script:ids | ForEach-Object { "'$_'" }) -join ','
        $count = Compose exec -T postgres psql -w -U postgres -d intellisearch -At -v ON_ERROR_STOP=1 -c "SELECT count(DISTINCT document_id) FROM chunks WHERE document_id IN ($ids) AND vector_dims(embedding)=384;"
        Assert ($count -eq '4') 'Expected 384-dimensional vectors for all four fixtures.'
    }

    Check 'Phase 3: top-k retrieval, workspace isolation and no-answer fallback' {
        $body = @{workspace_id=$script:workspace; query=$question} | ConvertTo-Json -Compress
        $lookup = "import sys; from urllib.request import Request, urlopen; print(urlopen(Request('http://rag-engine:8000/internal/query', data=sys.stdin.buffer.read(), headers={'Content-Type':'application/json'})).read().decode())"
        $result = ($body | docker @compose exec -T rag-engine python -c $lookup) | ConvertFrom-Json
        Assert ($LASTEXITCODE -eq 0 -and $result.chunks.Count -le 5) 'Top-k query failed.'
        $chunk = $result.chunks[0]
        Assert ($chunk.document_id -eq $script:pdf -and $chunk.metadata.page -eq 1 -and $chunk.content -match 'cobalt kestrel') 'Retrieval did not find the fact and page.'
        $script:chunk = $chunk.chunk_id
        if (!$SkipLiveProviders) {
            $blank = Api Post "/api/workspaces/$script:empty/chat" @{message=$question} $script:token
            Assert ($blank.answer -eq $unknown -and !$blank.citations) 'An empty workspace returned information.'
            $unrelated = Api Post "/api/workspaces/$script:workspace/chat" @{message='How did the Jurassic sauropods evolve?'} $script:token
            Assert ($unrelated.answer -eq $unknown -and !$unrelated.citations) 'An unrelated question returned information.'
        }
    }

    Check 'Phase 3: mock-transport fallback ordering and citation validation' {
        Get-Content (Join-Path $PSScriptRoot 'smoke-providers.py') -Raw | docker @compose exec -T rag-engine python -
        Assert ($LASTEXITCODE -eq 0) 'Provider routing or citation validation failed.'
    }

    if ($SkipLiveProviders) {
        Write-Host 'SKIP Phase 3: live cited generation and provider fallback'
    } else {
        $probe = @'
import asyncio
import logging
import sys
from providers import ProviderUnavailable, complete
logging.basicConfig(level=logging.INFO, stream=sys.stdout)
try:
    asyncio.run(complete([{"role": "user", "content": "Reply with OK"}]))
except ProviderUnavailable:
    sys.exit("Provider generation unavailable")
'@
        CheckLive 'Phase 3: live Groq generation' {
            $output = $probe | docker @compose run --rm --no-deps -T -e 'GEMINI_API_KEY=' -e 'OPENROUTER_API_KEY=' rag-engine python -
            Assert ($LASTEXITCODE -eq 0 -and ($output -match 'LLM response provider=groq')) 'Groq did not complete the isolated request.'
        }
        CheckLive 'Phase 3: live cited generation' {
            $answer = Api Post "/api/workspaces/$script:workspace/chat" @{message=$question} $script:token
            Assert ($answer.answer -match 'cobalt kestrel') 'Answer lacks the known fact.'
            Assert ($answer.citations | Where-Object { $_.document_id -eq $script:pdf -and $_.chunk_id -eq $script:chunk }) 'Citations do not match the PDF and chunk.'
        }
        CheckLive 'Phase 3: isolated invalid Groq credential falls back to Gemini' {
            $output = $probe | docker @compose run --rm --no-deps -T -e GROQ_API_KEY=invalid-smoke-credential rag-engine python -
            Assert ($LASTEXITCODE -eq 0 -and ($output -match 'LLM response provider=gemini')) 'Gemini did not complete the fallback request.'
        }
        $openRouter = Compose exec -T rag-engine python -c "import os; print(bool(os.getenv('OPENROUTER_API_KEY')))"
        if ($openRouter -eq 'True') {
            CheckLive 'Phase 3: live OpenRouter fallback attempt' {
                $output = $probe | docker @compose run --rm --no-deps -T -e GROQ_API_KEY=invalid-smoke-credential -e GEMINI_API_KEY=invalid-smoke-credential rag-engine python -
                Assert ($LASTEXITCODE -eq 0 -and ($output -match 'LLM response provider=openrouter')) 'OpenRouter did not complete the fallback request.'
            }
        } else {
            Write-Host 'SKIP Phase 3: OpenRouter key is optional and unset'
        }
    }

    if (!$SkipLiveProviders -and $script:liveFailures -eq 0) {
        Check 'Phase 5: MCP discovery, exact arithmetic and tool errors' {
            $probe = @'
import asyncio
from agent import discover, invoke, InvalidCalculation
async def main():
    for tool in ("calculate", "search_documents"):
        assert (await discover(tool))["function"]["name"] == tool
    assert (await invoke("calculate", {"expression": "4821*37"}))["result"] == "178377"
    for expression in ("1/0", "sum([1, 2])"):
        try:
            await invoke("calculate", {"expression": expression})
        except InvalidCalculation:
            pass
        else:
            raise AssertionError("Invalid arithmetic was accepted")
asyncio.run(main())
'@
            $probe | docker @compose exec -T rag-engine python -
            Assert ($LASTEXITCODE -eq 0) 'MCP protocol discovery or error handling failed.'
        }

        Check 'Phase 5: agent invokes calculator with exact result' {
            $events = @(ChatEvents $script:workspace 'What is 4821 multiplied by 37?')
            Assert (($events | Where-Object event -eq 'done').data.tool -eq 'calculate') 'The agent did not invoke the calculator.'
            Assert ((($events | Where-Object event -eq 'token').data.text -join '') -eq '178377') 'The calculator output is incorrect.'
            $invalid = @(ChatEvents $script:workspace 'Use the calculator to evaluate 1/0.')
            Assert ($invalid[-1].event -eq 'error' -and $invalid[-1].data.message -match 'could not evaluate') 'An invalid calculation did not produce a clean error.'
        }

        Check 'Phases 4-5: knowledge-base MCP and progressive SSE citations' {
            $events = @(ChatEvents $script:workspace $question)
            $tokens = @($events | Where-Object event -eq 'token')
            Assert ($events[-1].event -eq 'done' -and $events[-1].data.tool -eq 'search_documents') 'Knowledge-base MCP tool did not finish.'
            Assert ($tokens.Count -ge 2 -and ($tokens.data.text -join '') -match 'cobalt kestrel') 'Expected multiple streamed answer pieces containing the known fact.'
            $citations = ($events | Where-Object event -eq 'citations').data.citations
            Assert ($citations | Where-Object { $_.document_id -eq $script:pdf -and $_.chunk_id -eq $script:chunk }) 'Streamed citations do not match the PDF and chunk.'
        }

        Check 'Phase 5: unrelated question and workspace boundaries over SSE' {
            $cases = @(
                @{workspace=$script:empty; question=$question}
                @{workspace=$script:workspace; question='How did the Jurassic sauropods evolve?'}
            )
            foreach ($case in $cases) {
                $events = @(ChatEvents $case.workspace $case.question)
                Assert ($events[-1].event -eq 'done') 'The no-answer stream did not finish.'
                Assert ((($events | Where-Object event -eq 'token').data.text -join '') -eq $unknown) 'An unsupported question returned information.'
                Assert (!($events | Where-Object event -eq 'citations').data.citations) 'An unsupported question returned citations.'
            }
        }

        Check 'Phase 5: stopped and unresponsive MCP services fail gracefully' {
            $readyProbe = @'
import asyncio
import logging
import sys
from agent import discover, ToolUnavailable
logging.disable(logging.CRITICAL)
try:
    asyncio.run(discover(sys.argv[1]))
    print("ready")
except ToolUnavailable:
    print("starting")
'@
            try {
                Compose stop -t 2 calculator-server | Out-Null
                $events = @(ChatEvents $script:workspace 'What is 4821 multiplied by 37?')
                Assert ($events[-1].event -eq 'error' -and $events[-1].data.message -match 'temporarily unavailable') 'Stopped MCP service did not yield a safe error.'
            } finally {
                Compose start calculator-server | Out-Null
            }
            WaitReady 'calculator MCP discovery after restart' {
                ($readyProbe | docker @compose exec -T rag-engine python - calculate) -eq 'ready'
            }
            try {
                Compose pause knowledge-base-server | Out-Null
                $events = @(ChatEvents $script:workspace $question)
                Assert ($events[-1].event -eq 'error' -and $events[-1].data.message -match 'temporarily unavailable') 'Unresponsive MCP service did not yield a safe error.'
            } finally {
                Compose unpause knowledge-base-server | Out-Null
            }
            WaitReady 'knowledge-base MCP discovery after unpause' {
                ($readyProbe | docker @compose exec -T rag-engine python - search_documents) -eq 'ready'
            }
            $events = @(ChatEvents $script:workspace 'What is 4821 multiplied by 37?')
            Assert ($events[-1].event -eq 'done') 'The agent did not recover after restarting its tools.'
        }

        Check 'Phase 4: client disconnect leaves gateway available' {
            $program = @'
const fs = require('node:fs');
const data = JSON.parse(fs.readFileSync(0, 'utf8').trim());
async function run() {
  const controller = new AbortController();
  const url = 'http://gateway:4000';
  const response = await fetch(url + '/api/workspaces/' + data.workspace + '/chat', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + data.token, Accept: 'text/event-stream', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: data.question }),
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok) throw new Error();
  const reader = response.body.getReader();
  const first = await reader.read();
  if (first.done || !first.value.length) throw new Error();
  controller.abort();
  await reader.cancel().catch(() => {});
  if (!(await fetch(url + '/health')).ok) throw new Error();
}
run().catch(() => { process.exitCode = 1; });
'@
            @{workspace=$script:workspace; token=$script:token; question=$question} | ConvertTo-Json -Compress |
                docker @compose exec -T gateway node -e $program
            Assert ($LASTEXITCODE -eq 0) 'Disconnect check failed or gateway stopped responding.'
        }
    }

    Check 'Phase 8: owner-only deletion cascades to indexed chunks' {
        $path = "/api/documents/$script:pdf"
        ExpectStatus 404 { Api Delete $path $null $script:otherToken }
        Api Delete $path $null $script:token | Out-Null
        ExpectStatus 404 { Api Delete $path $null $script:token }
        $documents = (Api Get "/api/workspaces/$script:workspace/documents" $null $script:token)
        Assert ($script:pdf -notin $documents.id -and $documents.Count -eq 3) 'Deletion altered the wrong documents.'
        $remaining = Compose exec -T postgres psql -w -U postgres -d intellisearch -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM chunks WHERE document_id='$script:pdf';"
        Assert ($remaining -eq '0') 'A deleted document still has indexed chunks.'
    }

    Check 'Phase 10: invalid access token and blank chat request return clean errors' {
        ExpectStatus 401 { Api Get '/api/auth/me' $null 'invalid-smoke-token' }
        ExpectStatus 400 { Api Post "/api/workspaces/$script:workspace/chat" @{message='   '} $script:token }
    }

    Check 'Phase 1: logout revokes the session' {
        Api Post '/api/auth/logout' $null $null $session | Out-Null
        ExpectStatus 401 { Api Get '/api/auth/me' $null $script:token }
        ExpectStatus 401 { Api Post '/api/auth/refresh' $null $null $session }
    }
    if ($SkipLiveProviders) { exit 2 }
    if ($script:liveFailures -gt 0) { exit 1 }
    exit 0
} catch {
    $reason = if ($_.Exception.Response) { "HTTP $([int]$_.Exception.Response.StatusCode)" } else { $_.Exception.Message }
    Write-Host "FAIL ${script:stage} - $reason"
    exit 1
} finally {
    if ($restoreStack) {
        $previousPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            docker compose -f (Join-Path $root 'infra/docker-compose.yml') up -d --no-deps rag-engine 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 0) { Write-Host 'Could not restore the normal RAG container after the test.' }
        } finally {
            $ErrorActionPreference = $previousPreference
        }
    }
    if (Test-Path -LiteralPath $fixture) {
        Get-ChildItem -LiteralPath $fixture -File | Remove-Item -Force
        Remove-Item -LiteralPath $fixture
    }
}
