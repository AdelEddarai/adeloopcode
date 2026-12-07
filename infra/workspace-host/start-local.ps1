# Registers (once) and starts the Windows scheduled task that runs the local
# WSL workspace host, then prints its status and the current public URL.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra\workspace-host\start-local.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra\workspace-host\start-local.ps1 -Stop
#
# The task runs `wsl.exe -d Ubuntu -- bash ~/.ytimesy/run-local.sh` at logon and
# restarts it if it stops. Run-local.sh supervises the host and the Cloudflare
# quick tunnel. systemd user services are not used because WSL's user manager
# cannot attach to its own cgroup on this machine.
param(
	[string]$Distro = 'Ubuntu',
	[switch]$Stop
)

$ErrorActionPreference = 'Stop'
$taskName = 'ytimesy-workspace-host'
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'

function Get-WslHome {
	$value = (& $wsl -d $script:Distro -- bash -lc 'echo $HOME' 2>$null | Out-String).Trim()
	if (-not $value.StartsWith('/')) { throw "Could not read the home directory inside $script:Distro." }
	return $value
}

if ($Stop) {
	Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
	& $wsl -d $Distro -- bash -lc 'pkill -f /home/*/.ytimesy/host/server.mjs; pkill -f "cloudflared tunnel --url"' 2>$null
	Write-Output "stopped $taskName"
	return
}

$wslHome = Get-WslHome
$supervisor = "$wslHome/.ytimesy/run-local.sh"

$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if (-not $existing) {
	$action = New-ScheduledTaskAction -Execute $wsl -Argument "-d $Distro -- bash `"$supervisor`""
	$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
	$settings = New-ScheduledTaskSettingsSet `
		-RestartCount 999 `
		-RestartInterval (New-TimeSpan -Minutes 1) `
		-ExecutionTimeLimit ([TimeSpan]::Zero) `
		-StartWhenAvailable `
		-AllowStartIfOnBatteries `
		-DontStopIfGoingOnBatteries
	Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
		-Description 'ytimesy local workspace host (WSL + Cloudflare quick tunnel)' -Force | Out-Null
	Write-Output "registered scheduled task $taskName (runs at logon as $env:USERNAME)"
} else {
	Write-Output "scheduled task $taskName already registered"
}

if ((Get-ScheduledTask -TaskName $taskName).State -ne 'Running') {
	Start-ScheduledTask -TaskName $taskName
}

$url = ''
for ($i = 0; $i -lt 90; $i++) {
	Start-Sleep -Seconds 2
	$url = (& $wsl -d $Distro -- bash -lc 'cat ~/.ytimesy/tunnel-url.txt 2>/dev/null' 2>$null | Out-String).Trim()
	if ($url) { break }
}

$task = Get-ScheduledTask -TaskName $taskName
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Output ''
Write-Output "task:  $($task.TaskName) ($($task.State))"
Write-Output "last:  result $($info.LastTaskResult), restarts $($info.NumberOfMissedRuns)"
if ($url) {
	Write-Output "public host URL: $url"
	Write-Output ''
	Write-Output 'YTIMESY_EC2_WORKSPACES=1'
	Write-Output 'YTIMESY_EC2_WORKSPACE_USERS=*'
	Write-Output 'YTIMESY_EC2_FIRST=1'
	Write-Output 'YTIMESY_EC2_BUILDS=1'
	Write-Output "YTIMESY_EC2_WORKSPACE_HOSTS=$url"
} else {
	Write-Output 'no tunnel URL yet; the host log has the reason:'
	& $wsl -d $Distro -- bash -lc 'tail -20 ~/.ytimesy/host.log ~/.ytimesy/tunnel.log'
}
