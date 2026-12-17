@echo off
TITLE Multi-Tenant SaaS Application Platform Control Plane
COLOR 0B

echo ========================================================
echo    Starting Multi-Tenant SaaS Application Platform
echo ========================================================
echo.

cd /d "%~dp0backend"

echo [1/2] Verifying Node.js dependencies...
if not exist "node_modules\" (
    echo Installing backend dependencies...
    call npm install
)

echo.
echo [2/2] Launching Multi-Tenant SaaS Server on Port 4000...
start "" "http://localhost:4000"
node server.js

pause
