@echo off
setlocal
title D.R.A.G.O. Fantasy Assistant

:: Change working directory to the directory where this script is located
cd /d "%~dp0"

echo ==================================================================
echo   🏈 Starting D.R.A.G.O. Fantasy Assistant...
echo ==================================================================

:: Check for python, py, or python3 on PATH and run the first available.
:: Do not retry other interpreters if server.py exits with a runtime error (e.g. occupied port).
where python >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    python server.py %*
    goto :handle_exit
)

where py >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo Python command not recognized on PATH, trying 'py' launcher...
    py server.py %*
    goto :handle_exit
)

where python3 >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo Trying 'python3'...
    python3 server.py %*
    goto :handle_exit
)

:: If all failed to be found on PATH, alert user and keep window open
echo.
echo [ERROR] Python could not be found on your system PATH.
echo Please make sure Python 3 is installed and added to your PATH environment variable.
echo Download Python: https://www.python.org/downloads/
echo.
pause
exit /b 1

:handle_exit
set "EXIT_CODE=%ERRORLEVEL%"
exit /b %EXIT_CODE%
