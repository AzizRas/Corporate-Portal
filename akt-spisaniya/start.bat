@echo off
cd /d "%~dp0"
start "" http://localhost:3050
node server.js
pause
