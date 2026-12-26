@echo off
chcp 65001 >nul
setlocal
set "NODE_EXE=node"
if exist "%~dp0..\runtime\node\node.exe" (
  set "NODE_EXE=%~dp0..\runtime\node\node.exe"
)
"%NODE_EXE%" "%~dp0shirokiy-mc.js" %*
exit /b %ERRORLEVEL%
