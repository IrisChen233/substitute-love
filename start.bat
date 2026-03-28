@echo off
chcp 65001 >nul 2>&1
title 替身恋人 - Substitute Love

echo ============================================
echo   替身恋人 - 30天校园恋爱模拟 Galgame
echo ============================================
echo.

cd /d "%~dp0"

:: 检查 node_modules 是否存在
if not exist "node_modules" (
    echo [*] 首次运行，正在安装依赖...
    call npm install
    if errorlevel 1 (
        echo [!] 依赖安装失败，请检查 Node.js 是否已安装
        pause
        exit /b 1
    )
    echo [√] 依赖安装完成
    echo.
)

echo [*] 正在启动游戏...
echo [*] 启动后会自动打开浏览器
echo [*] 按 Ctrl+C 可关闭游戏
echo.

node node_modules/vite/bin/vite.js
