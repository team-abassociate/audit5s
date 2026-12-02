@echo off
REM Drag a filled VSM workbook (.xlsx) onto this file to build the VSM.
REM Double-click it without a file to create a fresh blank template.
setlocal
cd /d "%~dp0"
where py >nul 2>nul && (set PY=py) || (set PY=python)
%PY% -m pip install --quiet --disable-pip-version-check openpyxl
if "%~1"=="" (
    %PY% vsm.py template "%~dp0My_VSM_Input.xlsx"
    echo.
    echo Fill in My_VSM_Input.xlsx, then drag it onto run_vsm.bat.
) else (
    %PY% vsm.py build "%~1" --pdf
)
echo.
pause
