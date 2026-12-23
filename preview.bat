@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PORT_START=18080"
set "PORT_END=18099"
set "DECK_PATH=/decks/2026-kosme-youth-loan/"
set "PORT="

echo ========================================================
echo   ToeStudio PPT Local Preview & Inline Edit Server
echo   Root  : %CD%
echo   Ports : %PORT_START% - %PORT_END% (auto-select free port)
echo ========================================================
echo.

for /L %%P in (%PORT_START%,1,%PORT_END%) do (
    netstat -ano 2>nul | findstr /R /C:":%%P .*LISTENING" >nul 2>nul
    if errorlevel 1 (
        set "PORT=%%P"
        goto :port_found
    )
)

echo [ERROR] All ports between %PORT_START% and %PORT_END% are currently in use.
echo         Close an unused local server and run preview.bat again.
echo.
pause
exit /b 1

:port_found
set "PREVIEW_ROOT=%CD%"
set "PREVIEW_PORT_START=%PORT%"
set "PREVIEW_PORT_END=%PORT_END%"
set "PREVIEW_DECK_PATH=%DECK_PATH%"

python -c "import http.server, json" >nul 2>nul
if not errorlevel 1 goto :run_python

py -3 -c "import http.server, json" >nul 2>nul
if not errorlevel 1 goto :run_py

node -v >nul 2>nul
if not errorlevel 1 goto :run_node

echo [ERROR] No supported runtime found (python, py -3, or node).
echo         Please install Node.js or Python 3 and run preview.bat again.
echo.
pause
exit /b 1

:run_python
echo [INFO] Runtime detected: python (preview-server.py)
echo [INFO] Inline Edit Autosave API: enabled (127.0.0.1 only)
echo [INFO] Press Ctrl+C to stop.
echo.
python "%CD%\shared\server\preview-server.py"
goto :after_server

:run_py
echo [INFO] Runtime detected: py -3 (preview-server.py)
echo [INFO] Inline Edit Autosave API: enabled (127.0.0.1 only)
echo [INFO] Press Ctrl+C to stop.
echo.
py -3 "%CD%\shared\server\preview-server.py"
goto :after_server

:run_node
echo [INFO] Runtime detected: node (preview-server.mjs)
echo [INFO] Inline Edit Autosave API: enabled (127.0.0.1 only)
echo [INFO] Press Ctrl+C to stop.
echo.
node "%CD%\shared\server\preview-server.mjs"
goto :after_server

:after_server
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" goto :done
echo.
echo [ERROR] Local preview server exited unexpectedly (code %EXIT_CODE%).
echo.
pause
exit /b %EXIT_CODE%

:done
endlocal
