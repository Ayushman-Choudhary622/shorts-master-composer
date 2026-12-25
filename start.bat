@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv" (
    echo Creating virtual environment...
    python -m venv .venv
)

call ".venv\Scripts\activate.bat"
echo Checking dependencies...
pip install -q -r requirements.txt

echo Starting Shorts Master Composer...
python run.py
pause
