@echo off
chcp 65001 >nul
echo ============================================================
echo   حسام سوفت — بناء تطبيق الكمبيوتر EXE (64-bit و 32-bit)
echo ============================================================
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [تنبيه] لم يتم العثور على Node.js على هذا الجهاز.
    echo يمكنك بناء ملف EXE و APK تلقائياً عبر GitHub Actions بدون تثبيت أي أدوات.
    pause
    exit /b
)
call npm install
call npm run build-exe
echo.
echo ✅ اكتمل البناء! ستجد ملفات EXE داخل مجلد dist
pause
