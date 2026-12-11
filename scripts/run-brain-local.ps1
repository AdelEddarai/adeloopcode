# Runs the ACode Cloud brain locally (free path while it cannot live on a
# free host): reads cloud/.env.local into this process's environment, then
# starts the brain with `npm run cloud`. Pair with a Cloudflare quick tunnel
# (cloudflared tunnel --url http://localhost:8080) to give it a public URL.
#
#   .\scripts\run-brain-local.ps1           start the brain
#   .\scripts\run-brain-local.ps1 -CheckOnly  just show which keys are set
#
# Values are never printed and never committed; cloud/.env.local stays local.
param([switch]$CheckOnly)

$envFile = Join-Path $PSScriptRoot "..\cloud\.env.local"
if (-not (Test-Path $envFile)) { throw "Missing $envFile - copy cloud/.env.example to cloud/.env.local and fill it in." }

$needed = @("REDIS_URL", "ACODE_CLOUD_SECRET", "ACODE_BRAIN_SECRET", "DATABASE_URL")
$seen = @{}
foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
    $key = $matches[1]; $value = $matches[2].Trim().Trim('"').Trim("'")
    [Environment]::SetEnvironmentVariable($key, $value, "Process")
    $seen[$key] = [bool]$value
  }
}

foreach ($key in $needed) {
  if (-not $seen[$key]) { Write-Warning "$key is empty in cloud/.env.local - the brain will refuse to start." }
}
if ($CheckOnly) {
  foreach ($key in ($seen.Keys | Sort-Object)) { "{0} : {1}" -f $key, $(if ($seen[$key]) { "SET" } else { "empty" }) }
  return
}

$repo = Join-Path $PSScriptRoot ".."
Push-Location $repo
try { npm run cloud } finally { Pop-Location }
