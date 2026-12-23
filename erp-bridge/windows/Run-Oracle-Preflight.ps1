# Read-only diagnostic. Runs only in the current user's local app data.
# No ERP/Apache/PHP service changes and no automatic worker registration.
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'DaesungHR\oracle-preflight'
$source = Join-Path (Split-Path -Parent $PSScriptRoot) 'oracle_preflight.py'
if (!(Test-Path -LiteralPath $source)) { throw 'Run this script from the extracted erp-bridge/windows folder.' }
if (!(Get-Command py.exe -ErrorAction SilentlyContinue)) { throw 'Python 3.12 launcher not found. Install approved Python 3.12 locally first.' }
& py.exe -3.12 --version
if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required.' }
New-Item -ItemType Directory -Force -Path $base | Out-Null
$venv = Join-Path $base '.venv'
$python = Join-Path $venv 'Scripts\python.exe'
if (!(Test-Path -LiteralPath $python)) {
    Write-Host 'Install the diagnostic-only Python environment under your local profile? No ERP services will change.'
    if ((Read-Host 'Enter YES to proceed') -cne 'YES') { exit 1 }
    & py.exe -3.12 -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'venv creation failed' }
}
& $python -c "from importlib.metadata import distributions;import sys;sys.exit(0 if any(d.metadata['Name'].lower()=='oracledb' and d.version=='3.3.0' for d in distributions()) else 1)"
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Install pinned python-oracledb==3.3.0 into the isolated diagnostic environment?'
    if ((Read-Host 'Enter YES to proceed') -cne 'YES') { exit 1 }
    & $python -m pip install --disable-pip-version-check 'oracledb==3.3.0'
    if ($LASTEXITCODE -ne 0) { throw 'driver installation failed' }
}
$report = Join-Path $base ("oracle-preflight-" + (Get-Date -Format "yyyyMMdd-HHmmss-fff") + ".json")
& $python $source --report $report
$rc = $LASTEXITCODE
Write-Host "Report: $report"
Write-Host 'Only share the JSON report after reviewing it. Do not share credentials.'
exit $rc
