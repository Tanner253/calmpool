# Register (or remove) the "calm loop" scheduled task. The owner runs this at launch; nothing runs before.
# It starts tools/loop-service.ps1 at logon and every 15 minutes after (a second copy is ignored while
# one runs), headless through conhost, for the current user only, with no window.
#   powershell -ExecutionPolicy Bypass -File tools/schedule.ps1           register and start it
#   powershell -ExecutionPolicy Bypass -File tools/schedule.ps1 -NoStart  register only
#   powershell -ExecutionPolicy Bypass -File tools/schedule.ps1 -Remove   stop the loop and remove the task
param([switch]$Remove, [switch]$NoStart)
$name = 'calm loop'
$root = Split-Path -Parent $PSScriptRoot
if ($Remove) {
  Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  # only this repo's loop and service: other node and powershell processes are left alone
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'powershell.exe'" |
    Where-Object { $_.CommandLine -and ($_.CommandLine -like "*$root*loop-service.ps1*" -or ($_.CommandLine -like '*loop/run.mjs*' -and (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.ParentProcessId)").CommandLine -like '*loop-service.ps1*')) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Write-Output "removed $name"
  exit 0
}
$script = Join-Path $PSScriptRoot 'loop-service.ps1'
$node = (Get-Command node).Source
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" `
  -Argument "--headless `"$ps`" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command `"`$env:CALM_NODE='$node'; & '$script'`"" `
  -WorkingDirectory $root
$logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($logon, $every) -Settings $settings -Principal $principal `
  -Description 'calm: search for a better fee rule every 30 minutes, verify it in Lean, propose it to the pool behind its waiting period, and publish the family tree.' -Force | Out-Null
if (-not $NoStart) { Start-ScheduledTask -TaskName $name; Write-Output "registered and started $name" } else { Write-Output "registered $name (not started)" }
