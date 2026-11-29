@echo off
rem Forma Studio on this computer only: http://127.0.0.1:8000/
rem Stop: Ctrl+C or close this window.
cd /d "%~dp0"
".venv\Scripts\python.exe" scripts\serve.py
pause
