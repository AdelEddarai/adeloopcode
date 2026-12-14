# Stop every ACode left running in the background, so the next `npm run desktop`
# starts the fresh build instead of focusing the old one.
#
# Matches only this app: the packaged ACode.exe, this repo's dev electron.exe,
# and a node server started from this repo (bin/acode.mjs, dist/main, local main).
# Nothing else on the machine is touched. Run it as `npm run stop`, via
# scripts\stop-acode.bat, or directly. -ListOnly shows what would be stopped.
param([switch]$ListOnly)

$repo = Split-Path -Parent $PSScriptRoot
$targets = Get-CimInstance Win32_Process | Where-Object {
  $cmd = if ($_.CommandLine) { $_.CommandLine } else { "" }
  $exe = if ($_.ExecutablePath) { $_.ExecutablePath } else { "" }
  ($_.Name -eq "ACode.exe") -or
  ($_.Name -eq "electron.exe" -and ($exe -like "*adeloopcode*" -or $cmd -like "*adeloopcode*")) -or
  ($_.Name -eq "node.exe" -and $cmd -like "*adeloopcode*" -and $cmd -match "bin[\\/]acode\.mjs|dist[\\/]main|src[\\/]local[\\/]main")
}

if (-not $targets) {
  Write-Host "No ACode is running in the background."
  return
}

Write-Host "ACode processes found:"
$targets | ForEach-Object { Write-Host ("  PID {0,-6} {1}" -f $_.ProcessId, $_.Name) }
if ($ListOnly) { return }

# Ask nicely first (the main windows we can reach), give them a moment, then stop the rest.
$targets | ForEach-Object {
  try {
    $p = Get-Process -Id $_.ProcessId -ErrorAction Stop
    if ($p.MainWindowHandle -ne 0) { $null = $p.CloseMainWindow() }
  } catch { }
}
Start-Sleep -Seconds 3

$left = @()
foreach ($t in $targets) {
  if (Get-Process -Id $t.ProcessId -ErrorAction SilentlyContinue) { $left += $t.ProcessId }
}
foreach ($id in $left) {
  try { Stop-Process -Id $id -Force -ErrorAction Stop; Write-Host "Stopped PID $id" }
  catch { Write-Host "Could not stop PID ${id}: $($_.Exception.Message)" }
}
Start-Sleep -Milliseconds 500
$still = @($targets | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
if ($still.Count -eq 0) { Write-Host "All ACode background processes are stopped. You can run npm run desktop now." }
else { Write-Host "Still running: $($still.ProcessId -join ', ')" }
