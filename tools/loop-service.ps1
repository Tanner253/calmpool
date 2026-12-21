# Keeps the calm loop running on this PC. Started by the "calm loop" scheduled task (tools/schedule.ps1),
# headless; one instance at a time (a mutex, and the task ignores new instances while one runs).
#
# The network: CALM_CLUSTER if set, else data/site-cluster.txt ("devnet" when missing), read again
# before every start. The loop starts once data/deployment.<network>.json exists (devnet: loop/setup.mjs;
# mainnet: the launch console), and is restarted 60 s after it exits.
#
# Settings: anything already in the environment wins; otherwise the proposed pace below. Secrets are
# never set here: the Claude key comes from calm/.env (ANTHROPIC_API_KEY, read by engine/evolve.mjs;
# without it the search runs on mutation and crossover only), the RPC from keys/rpc.<network>.txt, the
# pool authority from keys/authority.json, and Blob writes from BLOB_READ_WRITE_TOKEN in calm/.env when
# a store exists (otherwise the tree is written to data/tree).
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$node = if ($env:CALM_NODE) { $env:CALM_NODE } else { 'node' }
if ($env:CALM_NODE) { $env:PATH = (Split-Path $env:CALM_NODE) + ';' + $env:PATH }
$mutex = New-Object System.Threading.Mutex($false, 'Local\CalmLoop')
if (-not $mutex.WaitOne(0)) { exit 0 }

# the proposed pace (awaiting the owner's yes; change here or set the variable in the task)
$defaults = [ordered]@{
  CALM_INTERVAL_MIN     = '120'                # a search every 2 hours (owner, 2026-12-21)
  CALM_MODEL            = 'claude-sonnet-5-5'  # one Claude call a run, effort medium
  CALM_EFFORT           = 'medium'
  CALM_CLAUDE_CALLS     = '1'
  CALM_GATE_MARGIN      = '1'                  # bps/day over the live rule, held out
  CALM_MIN_NEW_DATA_MIN = '120'                # minutes of new market data before a proposal
  EIDOS_LAB_BOARD       = '0'                  # Eidos's Fee Lab board (/lab/board): calm's site has none
  EIDOS_BREED           = '0'                  # Eidos's "bred for this pool" queue: calm's site has none
}
foreach ($k in $defaults.Keys) { if (-not [Environment]::GetEnvironmentVariable($k)) { [Environment]::SetEnvironmentVariable($k, $defaults[$k]) } }

# Blob token from calm/.env, if present (the loop reads the Claude key from it itself)
$dotenv = Join-Path $root '.env'
if (-not $env:BLOB_READ_WRITE_TOKEN -and (Test-Path $dotenv)) {
  $line = Get-Content $dotenv | Where-Object { $_ -match '^\s*BLOB_READ_WRITE_TOKEN\s*=' } | Select-Object -First 1
  if ($line) { $env:BLOB_READ_WRITE_TOKEN = ($line -replace '^\s*BLOB_READ_WRITE_TOKEN\s*=\s*', '').Trim().Trim('"') }
}

function Net {
  if ($env:CALM_CLUSTER) { return $env:CALM_CLUSTER.Trim() }
  $f = Join-Path $root 'data\site-cluster.txt'
  if (Test-Path $f) { (Get-Content $f -Raw).Trim() } else { 'devnet' }
}
function Note($m) { Add-Content -Path (Join-Path $root "data\loop.$(Net).service.log") -Value "$(Get-Date -Format o) $m" }
$quietUntil = Get-Date 0
while ($true) {
  $net = Net
  if ($net -ne 'devnet' -and $net -ne 'mainnet') { Note "network '$net': expected devnet or mainnet"; Start-Sleep -Seconds 300; continue }
  $env:EIDOS_CLUSTER = $net        # loop/lib/net.mjs
  $env:EIDOS_FOLLOW_SITE = '1'     # the loop stops between runs when data/site-cluster.txt changes
  if (-not (Test-Path (Join-Path $root "data\deployment.$net.json"))) {
    if ((Get-Date) -gt $quietUntil) { Note "waiting for data\deployment.$net.json"; $quietUntil = (Get-Date).AddHours(1) }
    Start-Sleep -Seconds 300; continue
  }
  Note "starting loop ($net, a run every $env:CALM_INTERVAL_MIN min, $env:CALM_MODEL x$env:CALM_CLAUDE_CALLS at $env:CALM_EFFORT)"
  # run.mjs keeps its own log (data/loop.<net>.log); these capture anything it prints on a crash
  $p = Start-Process $node -ArgumentList 'loop/run.mjs' -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput (Join-Path $root "data\loop.$net.out.log") -RedirectStandardError (Join-Path $root "data\loop.$net.err.log")
  Note "loop exited ($($p.ExitCode)); restarting in 60 s"
  Start-Sleep -Seconds 60
}
