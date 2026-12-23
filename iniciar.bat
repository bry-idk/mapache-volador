@echo off
chcp 65001 >nul
title Mapache y Libelula - Cielos Volumetricos
cd /d "%~dp0"

echo ==============================================
echo   Mapache y Libelula - Cielos Volumetricos
echo ==============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] No se encontro Node.js instalado en tu PC.
    echo Descargalo desde: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

if not exist "package.json" (
    echo [ERROR] No se encontro package.json en esta carpeta:
    echo %cd%
    echo.
    echo Coloca iniciar.bat dentro de:
    echo C:\Users\Brayan\Downloads\fox-dragonfly-sky
    echo.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Instalando dependencias por primera vez...
    call npm install
    if errorlevel 1 (
        echo.
        echo [ERROR] Hubo un problema al ejecutar npm install.
        pause
        exit /b 1
    )
    echo.
)

echo Iniciando el juego y abriendo tu navegador...
echo (Deja esta ventana abierta mientras juegas)
echo.
call npm run dev -- --open

if errorlevel 1 (
    echo.
    echo [ERROR] El servidor se detuvo con un error.
    pause
)
