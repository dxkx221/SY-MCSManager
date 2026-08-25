@echo off
setlocal
call npm run release
if errorlevel 1 exit /b %errorlevel%

echo Release completed: release\community
