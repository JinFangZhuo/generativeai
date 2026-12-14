@echo off
setlocal
cd /d "%~dp0"
node studio\start.mjs
if errorlevel 1 pause
