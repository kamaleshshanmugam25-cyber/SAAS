# Multi-Tenant SaaS Application Platform — PowerShell Launcher
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "   Starting Multi-Tenant SaaS Application Platform" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

$BackendDir = Join-Path $PSScriptRoot "backend"
Set-Location $BackendDir

if (-not (Test-Path "node_modules")) {
    Write-Host "[1/2] Installing backend dependencies via npm..." -ForegroundColor Yellow
    npm install
}

Write-Host "[2/2] Launching Multi-Tenant SaaS Server on http://localhost:4000 ..." -ForegroundColor Green
Start-Process "http://localhost:4000"
node server.js
