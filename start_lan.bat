@echo off
rem Forma Studio for the phone on the same Wi-Fi. Stop: Ctrl+C or close this window.
cd /d "%~dp0"
".venv\Scripts\python.exe" scripts\lan_run.py
pause
