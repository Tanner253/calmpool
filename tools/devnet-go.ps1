# Bring Eidos up on devnet once the authority key holds devnet SOL (1 SOL is enough; more is comfortable):
# deploy the program, create the pool, fund the faucet and the mirror bot, clear local-rehearsal
# artifacts from the site, then run three generations through the full loop (each one redeploys
# the site). Safe to re-run: finished steps are skipped. The "Eidos loop" scheduled task runs this
# by itself as soon as the authority is funded; run it by hand only if you want to watch.
#   powershell -ExecutionPolicy Bypass -File tools/devnet-go.ps1 [-Cluster local] [-Force]
param([string]$Cluster = 'devnet', [switch]$Force)
# Not 'Stop': Windows PowerShell turns any stderr line of a native command (the Solana CLI writes its
# progress there) into a terminating error. Native steps are checked through their exit codes.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:EIDOS_CLUSTER = $Cluster   # 'local' rehearses the same steps on the local validator
$ready = Join-Path $root "data\$Cluster.ready"
$cleared = Join-Path $root "data\$Cluster.site-cleared"
function Step($what) { Write-Output "`n== $(Get-Date -Format o) $what" }
function Check { if ($LASTEXITCODE -ne 0) { throw "failed (exit $LASTEXITCODE)" } }

$mutex = New-Object System.Threading.Mutex($false, 'Local\EidosBringUp')
if (-not $mutex.WaitOne(0)) { Write-Output 'another bring-up is running'; exit 3 }
try {
  if ((Test-Path $ready) -and -not $Force) { Write-Output "already up on $Cluster ($ready)"; exit 0 }
  $s = node loop/status.mjs 2>$null | ConvertFrom-Json; Check
  Write-Output "status: authority $($s.authoritySol) SOL, program deployed $($s.programDeployed), pool $($s.deployment)"

  if ($Cluster -eq 'devnet' -and -not $s.programDeployed) {
    Step 'deploy the program to devnet'
    if (-not $env:EIDOS_UPGRADE_KEY) { throw 'set EIDOS_UPGRADE_KEY to the upgrade-authority keypair (kept outside the repo)' }
    $up = (wsl -d eidos -u root -- wslpath -a ($env:EIDOS_UPGRADE_KEY -replace '\\', '/')).Trim()
    wsl -d eidos -u root -- env "EIDOS_UPGRADE_KEY=$up" bash tools/wsl-env.sh bash tools/devnet-deploy.sh; Check
  }
  if (-not $s.deployment) {
    Step 'create the test mints and the pool (generation 0)'
    node loop/setup.mjs; Check
  }
  Step 'fund the faucet and the mirror bot'
  node loop/fund.mjs faucet 0.25; Check
  node loop/fund.mjs mirror 0.03; Check

  if (-not (Test-Path $cleared)) {
    Step 'clear rehearsal artifacts from the site'
    Remove-Item -Force -ErrorAction SilentlyContinue site/data/gens/*.json, site/data/certs/*.lean, site/data/lineage.json, site/data/deployment.json
    Get-ChildItem proofs/Certs/Gen*.lean | Where-Object { $_.Name -ne 'Gen0000.lean' } | Remove-Item -Force
    Set-Content -Path $cleared -Value (Get-Date -Format o)
  }

  Step 'three generations through the full loop'
  node loop/run.mjs --generations 3; Check
  Set-Content -Path $ready -Value (Get-Date -Format o)
  Write-Output "`n$(Get-Date -Format o) up on $Cluster. Log: data/loop.$Cluster.log"
} finally { $mutex.ReleaseMutex() }
