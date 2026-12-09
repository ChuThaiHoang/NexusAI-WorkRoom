@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==================================================
echo   OrcaVN - Lop chay & toi uu Orca (Tieng Viet)
echo ==================================================
where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua tim thay Node.js tren may.
  echo Tai Node.js LTS tai https://nodejs.org/ roi chay lai file nay.
  pause
  exit /b 1
)
node orca-vn\server.mjs %*
if errorlevel 1 (
  echo.
  echo Ung dung da dung voi ma loi %errorlevel%.
  pause
)
