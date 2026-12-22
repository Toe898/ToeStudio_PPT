@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PORT_START=18080"
set "PORT_END=18099"
set "DECK_PATH=/decks/2026-kosme-youth-loan/"
set "PORT="

echo ========================================================
echo   ToeStudio PPT Local Preview Server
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
set "URL=http://localhost:%PORT%%DECK_PATH%"
set "PREVIEW_PORT_START=%PORT%"
set "PREVIEW_PORT_END=%PORT_END%"
set "PREVIEW_DECK_PATH=%DECK_PATH%"

python -c "import http.server" >nul 2>nul
if not errorlevel 1 goto :run_python

py -3 -c "import http.server" >nul 2>nul
if not errorlevel 1 goto :run_py

node -v >nul 2>nul
if not errorlevel 1 goto :run_node

where npx >nul 2>nul
if not errorlevel 1 goto :run_npx

echo [ERROR] No supported runtime found (python, py, node, or npx).
echo         Please install Node.js or Python 3 and run preview.bat again.
echo.
pause
exit /b 1

:run_python
echo [INFO] Runtime detected: python
echo [INFO] Starting HTTP server on port %PORT% ...
echo [INFO] URL: %URL%
echo [INFO] Press Ctrl+C to stop.
echo.
if not "%PREVIEW_NO_BROWSER%"=="1" start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start %URL%"
python -m http.server %PORT%
goto :after_server

:run_py
echo [INFO] Runtime detected: py -3
echo [INFO] Starting HTTP server on port %PORT% ...
echo [INFO] URL: %URL%
echo [INFO] Press Ctrl+C to stop.
echo.
if not "%PREVIEW_NO_BROWSER%"=="1" start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start %URL%"
py -3 -m http.server %PORT%
goto :after_server

:run_node
echo [INFO] Runtime detected: node (built-in static HTTP server)
echo [INFO] Binding first free port from %PREVIEW_PORT_START% to %PREVIEW_PORT_END% ...
echo [INFO] Press Ctrl+C to stop.
echo.
node -e "const http=require('http'),fs=require('fs'),path=require('path'),cp=require('child_process');const root=process.cwd(),startPort=Number(process.env.PREVIEW_PORT_START||18080),endPort=Number(process.env.PREVIEW_PORT_END||18099),deckPath=process.env.PREVIEW_DECK_PATH||'/';const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon','.mp4':'video/mp4','.webm':'video/webm','.woff':'font/woff','.woff2':'font/woff2','.pdf':'application/pdf','.txt':'text/plain; charset=utf-8'};let cur=startPort;const srv=http.createServer((req,res)=>{try{const raw=(req.url||'/').split('?')[0];let rel=decodeURIComponent(raw).replace(/^\/+/,'');if(rel==='favicon.ico'){rel='shared/assets/favicon.png';}let fp=path.resolve(root,rel);if(fp!==root&&!fp.startsWith(root+path.sep)){res.writeHead(403);return res.end('Forbidden');}if(fs.existsSync(fp)&&fs.statSync(fp).isDirectory()){if(!raw.endsWith('/')){res.writeHead(302,{Location:raw+'/'});return res.end();}fp=path.join(fp,'index.html');}if(!fs.existsSync(fp)||!fs.statSync(fp).isFile()){res.writeHead(404);return res.end('Not Found');}const st=fs.statSync(fp),ext=path.extname(fp).toLowerCase(),ct=mime[ext]||'application/octet-stream',rng=req.headers.range;if(rng&&rng.startsWith('bytes=')){const p=rng.slice(6).split('-'),s=Number(p[0])||0,e=p[1]?Math.min(Number(p[1]),st.size-1):st.size-1;res.writeHead(206,{'Content-Range':'bytes '+s+'-'+e+'/'+st.size,'Accept-Ranges':'bytes','Content-Length':e-s+1,'Content-Type':ct,'Cache-Control':'no-store'});return fs.createReadStream(fp,{start:s,end:e}).pipe(res);}res.writeHead(200,{'Content-Type':ct,'Content-Length':st.size,'Accept-Ranges':'bytes','Cache-Control':'no-store'});fs.createReadStream(fp).pipe(res);}catch(e){res.writeHead(500);res.end('Server Error');}});srv.on('error',e=>{if(e.code==='EADDRINUSE'&&cur<endPort){cur+=1;return srv.listen(cur);}console.error('[ERROR]',e.message);process.exit(1);});srv.on('listening',()=>{const openUrl='http://localhost:'+cur+deckPath;console.log('[READY] '+openUrl);if(process.env.PREVIEW_NO_BROWSER!=='1'){cp.spawn('cmd',['/c','start','',''+openUrl],{detached:true,stdio:'ignore'}).unref();}});srv.listen(cur);"
goto :after_server

:run_npx
echo [INFO] Runtime detected: npx serve
echo [INFO] Starting HTTP server on port %PORT% ...
echo [INFO] URL: %URL%
echo [INFO] Press Ctrl+C to stop.
echo.
if not "%PREVIEW_NO_BROWSER%"=="1" start "" /b cmd /c "ping -n 4 127.0.0.1 >nul & start %URL%"
call npx --yes serve -l %PORT% .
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
