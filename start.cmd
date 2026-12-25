@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" >nul 2>&1
if errorlevel 1 goto folder_error
if not exist "app.py" goto missing_app

python -I -B -X utf8 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if "%errorlevel%"=="0" goto run_python
py -3 -I -B -X utf8 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if "%errorlevel%"=="0" goto run_py

echo Python 3.11 or newer is required. Install it and enable python or py in PATH.
goto failed

:run_python
python -B -X utf8 app.py %*
goto finished

:run_py
py -3 -B -X utf8 app.py %*

:finished
set "result=%errorlevel%"
popd
if "%result%"=="0" exit /b 0
echo.
echo The app exited with code %result%. Check the message above.
pause
exit /b %result%

:missing_app
echo Cannot find app.py. Extract the whole folder before running start.cmd.
:failed
popd
pause
exit /b 1

:folder_error
echo Cannot open the app folder. Check its location and permissions.
pause
exit /b 1
