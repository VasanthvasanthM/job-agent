@echo off
cd /d "%~dp0"
echo Collecting jobs...
node ingest.js
echo.
echo Filtering and scoring...
node match.js
echo.
node build.js
echo.
start "" "%~dp0today.html"
