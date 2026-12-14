@echo off
rem Stop every ACode left running in the background (double-click me before `npm run desktop`).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-acode.ps1"
pause
