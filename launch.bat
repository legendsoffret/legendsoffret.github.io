@echo off
title WEB HERO - Guitar Hero & Clone Hero Online Port
echo Starting WEB HERO local server on http://localhost:8765 ...
start "" "http://localhost:8765"
node "%~dp0server.js"
