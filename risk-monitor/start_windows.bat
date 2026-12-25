@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 리스크 상시모니터링

rem ===== 설정 (필요하면 줄 앞의 rem 을 지우고 값을 바꾸세요) =====
rem 같은 공유기 안의 다른 PC와 휴대폰에서도 접속하려면 아래 줄을 켭니다.
rem set HOST=0.0.0.0
rem set PORT=8080
rem 자료를 둘 폴더를 바꾸려면 아래 줄을 켭니다.
rem set RM_DATA_DIR=D:\risk-data
if "%PORT%"=="" set PORT=8080

where node >nul 2>nul || goto nonode
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)" || goto oldnode

echo 필요한 구성 요소를 확인합니다. 처음에는 1~3분 걸립니다.
call npm install --no-audit --no-fund --prefer-offline >nul || goto fail
call npm run build >nul || goto fail

echo.
echo  이 창을 닫으면 프로그램이 멈춥니다. 쓰는 동안 창을 열어 두세요(최소화는 괜찮습니다).
echo  잠시 뒤 브라우저가 열립니다. 열리지 않으면 http://localhost:%PORT% 으로 접속하세요.
echo  처음 켰다면 아래에 나오는 설정 코드를 화면에 넣고 관리자 계정을 만드세요.
echo.
start "" cmd /c "timeout /t 6 >nul & start http://localhost:%PORT%"
node --disable-warning=ExperimentalWarning src\server\main.ts %*
pause
exit /b

:nonode
echo.
echo Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
pause
exit /b 1

:oldnode
echo.
echo Node.js가 오래된 버전입니다. https://nodejs.org 에서 LTS 버전(22.18 이상)을 설치한 뒤 다시 실행하세요.
pause
exit /b 1

:fail
echo.
echo 필요한 구성 요소를 준비하지 못했습니다. 인터넷 연결을 확인하고 다시 실행하세요.
pause
exit /b 1
