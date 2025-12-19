@echo off
echo 正在停止所有Node进程...
taskkill /F /IM node.exe 2>nul
timeout /t 2 /nobreak >nul
echo 正在启动服务器...
start "Battle Line Server" cmd /k "npm start"
echo 服务器已启动，请查看新窗口的日志

