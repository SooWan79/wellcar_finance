@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PI 프로세스 스튜디오

rem ===== 설정 (필요하면 줄 앞의 rem 을 지우고 값을 바꾸세요) =====
rem 고객사 자료를 외부 AI에 보내면 안 되는 프로젝트라면 아래 줄을 켜세요.
rem set PI_AI=off
rem 같은 네트워크의 다른 컴퓨터에서도 들어오게 하려면 아래 두 줄을 켜고, 주소를 이 컴퓨터의 것으로 바꾸세요.
rem set PI_HOST=0.0.0.0
rem set PI_URL=http://192.168.0.10:4300
rem 자료 폴더를 다른 곳에 두려면 아래 줄을 켜세요.
rem set PI_DATA=D:\pi_data
rem set PORT=4300
if "%PORT%"=="" set PORT=4300

where node >nul 2>nul || goto nonode
set NODE_MAJOR=0
for /f "tokens=1 delims=." %%v in ('node -p process.versions.node') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 goto oldnode

if not exist "node_modules\@ladybugdb\core\package.json" (
  echo [처음 실행] 필요한 구성 요소를 받습니다. 1~2분 걸립니다...
  call npm install --no-audit --no-fund || goto fail
)

echo.
echo  이 창을 닫으면 프로그램이 멈춥니다. 쓰는 동안 창을 열어 두세요. 최소화는 괜찮습니다.
echo  잠시 뒤 브라우저가 열립니다. 열리지 않으면 http://localhost:%PORT% 으로 접속하세요.
echo.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:%PORT%"
node server\index.js
pause
exit /b

:nonode
echo.
echo Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
pause
exit /b 1

:oldnode
echo.
echo Node.js 22 이상이 필요합니다. https://nodejs.org 에서 LTS 버전을 새로 설치한 뒤 다시 실행하세요.
pause
exit /b 1

:fail
echo.
echo 필요한 구성 요소를 받지 못했습니다. 인터넷 연결을 확인하고 다시 실행하세요.
pause
exit /b 1
