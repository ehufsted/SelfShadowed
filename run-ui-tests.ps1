# Runs the UI test (tests/ui.js) headless, with no installs: serves the repo
# with serve.ps1, opens the app itself (index.html, with its worker) in
# headless Chrome (or Edge), and over the DevTools protocol imports tests/ui.js
# in the page and prints what its run() returns.
#
#   powershell -ExecutionPolicy Bypass -File run-ui-tests.ps1
#
# The core harness (run-tests.ps1) cannot do this: it dumps the DOM under
# virtual time, which does not wait for a worker.
#
# Exits 0 when every check passes, 1 when any fails, 2 when it cannot run.
#
#   -Port       port for the local server (default 8096)
#   -DebugPort  Chrome's DevTools port (default 9469: an unusual one, so it
#               cannot attach to another headless Chrome on this machine)
#   -Browser    path to chrome.exe or msedge.exe, if not in a usual place
#   -Screenshot a .png path: where to save the page as the test leaves it

param(
  [int]$Port = 8096,
  [int]$DebugPort = 9469,
  [string]$Browser = '',
  [string]$Screenshot = ''
)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not $Browser) {
  $candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  )
  $Browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}
if (-not $Browser -or -not (Test-Path $Browser)) {
  Write-Host 'No Chrome or Edge found; pass -Browser <path to chrome.exe or msedge.exe>.'
  exit 2
}

$server = Start-Job -ScriptBlock {
  param($r, $p) powershell -NoProfile -ExecutionPolicy Bypass -File "$r\serve.ps1" -Port $p
} -ArgumentList $root, $Port
$profileDir = Join-Path $env:TEMP ("ss-ui-" + [guid]::NewGuid().ToString('N'))
$code = 2
$ws = $null
try {
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://localhost:$Port/index.html" | Out-Null; $up = $true }
    catch { Start-Sleep -Milliseconds 250 }
  }
  if (-not $up) { Write-Host "The test server did not start on port $Port."; exit 2 }

  Start-Process -FilePath $Browser -ArgumentList @(
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    "--remote-debugging-port=$DebugPort", "--user-data-dir=$profileDir", '--window-size=1400,900',
    "http://localhost:$Port/index.html") | Out-Null

  # the app's page target (127.0.0.1: DevTools does not listen on ::1, where localhost tries first)
  # (this run's own: its URL has this run's server port)
  $target = $null
  for ($i = 0; $i -lt 80 -and -not $target; $i++) {
    try {
      $list = Invoke-RestMethod -TimeoutSec 2 "http://127.0.0.1:$DebugPort/json/list"
      $pages = @($list | ForEach-Object { $_ } | Where-Object { $_.type -eq 'page' -and $_.url -like "http://localhost:$Port/*" })
      if ($pages.Count) { $target = $pages[0] }
    } catch { }
    if (-not $target) { Start-Sleep -Milliseconds 250 }
  }
  if (-not $target) { Write-Host "Chrome did not open the app on DevTools port $DebugPort."; try { Invoke-RestMethod "http://127.0.0.1:$DebugPort/json/list" | ForEach-Object { $_ } | ForEach-Object { Write-Host "  $($_.type) $($_.url)" } } catch { Write-Host "  $($_.Exception.Message)" }; exit 2 }

  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.ConnectAsync([Uri]($target.webSocketDebuggerUrl -replace '//localhost:', '//127.0.0.1:'), [Threading.CancellationToken]::None).Wait()
  # one DevTools call, and its reply (other messages are skipped)
  $script:nextId = 0
  $buf = New-Object byte[] 65536
  function Invoke-Eval([string]$expression, [int]$timeoutSec) {
    Invoke-Cdp 'Runtime.evaluate' @{ expression = $expression; awaitPromise = $true; returnByValue = $true } $timeoutSec
  }
  function Invoke-Cdp([string]$method, $params, [int]$timeoutSec) {
    $script:nextId++
    $id = $script:nextId
    $req = @{ id = $id; method = $method; params = $params } |
      ConvertTo-Json -Depth 5 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($req)
    $ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $bytes)), 'Text', $true, [Threading.CancellationToken]::None).Wait()
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
      $ms = New-Object IO.MemoryStream
      do {
        $t = $ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), [Threading.CancellationToken]::None)
        if (-not $t.Wait([Math]::Max(1000, ($deadline - (Get-Date)).TotalMilliseconds))) { return $null }
        $ms.Write($buf, 0, $t.Result.Count)
      } while (-not $t.Result.EndOfMessage)
      $text = [Text.Encoding]::UTF8.GetString($ms.ToArray())
      if ($text -match ('^\{"id":' + $id + ',')) { return ($text | ConvertFrom-Json) }
    }
    return $null
  }

  # the app loaded (its state on window), then the test, imported from the page's own origin
  $loaded = $false
  for ($i = 0; $i -lt 120 -and -not $loaded; $i++) {
    $r = Invoke-Eval "!!(location.port === '$Port' && document.readyState === 'complete' && window.selfShadowed)" 5
    $loaded = $r -and $r.result.result.value -eq $true
    if (-not $loaded) { Start-Sleep -Milliseconds 250 }
  }
  if (-not $loaded) { Write-Host 'The app did not load in the browser.'; exit 2 }
  $reply = Invoke-Eval "import('./tests/ui.js').then((m) => m.run()).catch((e) => 'FAIL the UI test threw: ' + (e && e.stack || e))" 300
  if (-not $reply) { Write-Host 'The UI test did not finish.'; exit 1 }
  if ($reply.result.exceptionDetails) { Write-Host "The UI test threw: $($reply.result.exceptionDetails.text)"; exit 1 }

  if ($Screenshot) {
    $shot = Invoke-Cdp 'Page.captureScreenshot' @{ format = 'png' } 30
    if ($shot -and $shot.result.data) { [IO.File]::WriteAllBytes($Screenshot, [Convert]::FromBase64String($shot.result.data)) }
  }
  $lines = ([string]$reply.result.result.value) -split "`n"
  $lines | ForEach-Object { Write-Host $_ }
  $summary = $lines | Where-Object { $_ -match '^(\d+) passed, (\d+) failed$' } | Select-Object -Last 1
  $code = if ($summary -and $summary -match ', 0 failed$' -and $summary -ne '0 passed, 0 failed') { 0 } else { 1 }
} finally {
  if ($ws) { $ws.Dispose() }
  # only this run's browser: the processes whose command line holds its own profile folder
  Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Job $server -ErrorAction SilentlyContinue
  Remove-Job $server -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 300
  Remove-Item -Recurse -Force $profileDir -ErrorAction SilentlyContinue
}
exit $code
