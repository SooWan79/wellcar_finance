; ENET 원격 브리지 설치 프로그램 (차량측 A·E-SYS측 B 공용 스크립트)
; build.sh가 다음처럼 부릅니다(경로는 모두 절대 경로):
;   makensis -INPUTCHARSET UTF8 -DROLE=A -DVERSION=1.0.0 -DBINDIR=... -DOUTDIR=... \
;            -DGUIDE=... -DNOTICE=... -DTHIRD=... -DICON=... -DWELCOME=... installer/setup.nsi

Unicode true
Target amd64-unicode
ManifestDPIAware true
RequestExecutionLevel admin
SetCompressor /SOLID lzma

!ifndef ROLE
  !error "ROLE=A 또는 ROLE=B 를 지정하세요"
!endif
!ifndef VERSION
  !define VERSION "1.0.0"
!endif

!if "${ROLE}" == "A"
  !define APPNAME   "ENET 원격 브리지 - 차량측(A)"
  !define SHORTNAME "ENET 원격 브리지 A (차량측)"
  !define LINKDESC  "차량 옆 PC에서 실행합니다. ENET으로 연결된 차량을 찾아 E-SYS PC(B)로 이어 줍니다."
  !define RULE_NAME "ENET Remote Bridge (A)"
  !define CFG_FILES "a.json"
  !define ICON_MARK "desktop_icon_a.txt"
!else if "${ROLE}" == "B"
  !define APPNAME   "ENET 원격 브리지 - E-SYS측(B)"
  !define SHORTNAME "ENET 원격 브리지 B (E-SYS측)"
  !define LINKDESC  "E-SYS PC에서 실행합니다. 차량 옆 PC(A)와 연결해 E-SYS가 원격 차량과 통신하게 합니다."
  !define RULE_NAME "ENET Remote Bridge (B)"
  !define RUN_NAME  "ENETRemoteBridge-B"
  !define CFG_FILES "b.json"
  !define ICON_MARK "desktop_icon_b.txt"
!else
  !error "ROLE은 A 또는 B 여야 합니다"
!endif

!define EXE       "ENETRemote-${ROLE}.exe"
!define REGKEY    "Software\Microsoft\Windows\CurrentVersion\Uninstall\ENETRemoteBridge-${ROLE}"
!define RUNKEY    "Software\Microsoft\Windows\CurrentVersion\Run"
!define MENUDIR   "ENET 원격 브리지"
!define GUIDELINK "사용 안내 (${ROLE})"

Name "${APPNAME}"
Caption "${APPNAME} ${VERSION} 설치"
OutFile "${OUTDIR}/ENETRemote-${ROLE}-Setup.exe"
InstallDir "$PROGRAMFILES64\ENET Remote Bridge\${ROLE}"
InstallDirRegKey HKLM "${REGKEY}" "InstallLocation"
BrandingText "ENET 원격 브리지 ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1042 "ProductName" "ENET 원격 브리지"
VIAddVersionKey /LANG=1042 "FileDescription" "${APPNAME} 설치 프로그램"
VIAddVersionKey /LANG=1042 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1042 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1042 "LegalCopyright" ""
VIAddVersionKey /LANG=1042 "LegalTrademarks" "BMW, E-SYS는 각 소유자의 상표입니다. 이 프로그램은 BMW와 관련이 없습니다."

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON   "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "설치를 그만둘까요?"
!define MUI_WELCOMEFINISHPAGE_BITMAP   "${WELCOME}"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${WELCOME}"
!define MUI_COMPONENTSPAGE_SMALLDESC

; ---- 설치 화면 ----
!define MUI_WELCOMEPAGE_TITLE "${APPNAME} 설치"
!if "${ROLE}" == "A"
  !define MUI_WELCOMEPAGE_TEXT "차량 옆 PC(ENET 케이블을 꽂는 PC)에 설치합니다. 이 PC에는 E-SYS가 없어도 됩니다.$\r$\n$\r$\n설치가 끝나면 바탕 화면에 실행 아이콘이 생깁니다. 실행한 뒤 E-SYS가 있는 PC(B)의 화면에 나오는 '연결 키'를 붙여 넣어 연결합니다.$\r$\n$\r$\nE-SYS가 있는 PC에는 'ENETRemote-B-Setup.exe'를 설치하세요.$\r$\n$\r$\n계속하려면 '다음'을 누르세요."
!else
  !define MUI_WELCOMEPAGE_TEXT "E-SYS가 설치된 PC에 설치합니다.$\r$\n$\r$\n설치가 끝나면 바탕 화면에 실행 아이콘이 생깁니다. E-SYS에서는 'Connection via gateway URL'에 tcp://127.0.0.1:6801 을 넣어 원격지 차량에 연결합니다. 화면에 나오는 '연결 키'를 차량 옆 PC(A)의 프로그램에 붙여 넣으세요.$\r$\n$\r$\n차량 옆 PC에는 'ENETRemote-A-Setup.exe'를 설치하세요.$\r$\n$\r$\n계속하려면 '다음'을 누르세요."
!endif
!insertmacro MUI_PAGE_WELCOME

!define MUI_PAGE_HEADER_TEXT "사용 전 확인 사항"
!define MUI_PAGE_HEADER_SUBTEXT "안전 수칙과 책임 범위를 확인하세요."
!define MUI_LICENSEPAGE_TEXT_TOP "아래 내용을 끝까지 읽어 주세요."
!define MUI_LICENSEPAGE_TEXT_BOTTOM "내용을 확인했고 이에 따라 사용하겠다면 '동의함'을 누르세요."
!insertmacro MUI_PAGE_LICENSE "${NOTICE}"

!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "설치를 마쳤습니다"
; 확인란이 있으면 글 칸이 좁아(약 5줄) 글이 잘리므로 TEXT_LARGE로 넓힙니다.
!define MUI_FINISHPAGE_TEXT "바탕 화면에 생긴 '${SHORTNAME}' 아이콘을 두 번 눌러 실행합니다(시작 메뉴에도 있음).$\r$\n$\r$\n실행하면 검은 창과 함께 브라우저에 프로그램 화면이 열립니다. 검은 창을 닫으면 프로그램이 끝납니다."
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "지금 실행"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "사용 안내 열기"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION ShowGuide
!insertmacro MUI_PAGE_FINISH

; ---- 제거 화면 ----
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Korean"

; 관리자 권한 없이(보통 권한으로) 실행합니다: 설치 프로그램은 관리자 권한이라, 그대로 실행하면
; 프로그램과 브라우저까지 관리자 권한으로 뜨기 때문입니다. 탐색기를 거치면 보통 권한이 됩니다.
Function LaunchApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${EXE}"'
FunctionEnd

Function ShowGuide
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\ENETRemote-Guide.html"'
FunctionEnd

!macro StopRunning
  ; 실행 중인 프로그램을 끝내야 파일을 바꿀 수 있습니다. 차량 코딩 중에 끊기면 제어기가 손상될 수 있으므로
  ; 실행 중이면 먼저 묻습니다(조용한 설치 /S에서는 묻지 않고 진행). find는 찾으면 0을 돌려줍니다.
  ; 시스템 폴더 경로를 따옴표 없이 적습니다(공백 없음): 겹친 따옴표를 피하고, 설치 파일 옆의 같은 이름 파일이
  ; 대신 실행되지 않게 하려는 것입니다. find의 /I는 Wine에 없어 쓰지 않습니다(파일 이름은 설치 프로그램이 정함).
  nsExec::Exec '"$SYSDIR\cmd.exe" /c $SYSDIR\tasklist.exe /FI "IMAGENAME eq ${EXE}" /NH | $SYSDIR\find.exe "${EXE}"'
  Pop $0
  ${If} $0 == 0
    ${If} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${SHORTNAME} 프로그램이 실행 중입니다.$\r$\n$\r$\nE-SYS로 차량을 코딩하는 중이면 '취소'를 누르고, 작업을 마친 뒤 다시 실행하세요.$\r$\n'확인'을 누르면 프로그램을 끝내고 계속합니다(A·B 연결이 끊어집니다)." /SD IDOK IDCANCEL`
      Abort "실행 중인 프로그램을 끝내지 않아 멈췄습니다."
    ${EndIf}
  ${EndIf}
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM ${EXE}'
  Pop $0
  ${If} $0 == 0
    DetailPrint "실행 중이던 프로그램을 끝냈습니다."
    Sleep 800
  ${EndIf}
!macroend

Section "프로그램 (필수)" SecMain
  SectionIn RO
  SetShellVarContext all
  !insertmacro StopRunning

  SetOutPath "$INSTDIR"
  File "${BINDIR}/${EXE}"
  File "/oname=ENETRemote-Guide.html" "${GUIDE}"
  File "/oname=THIRD_PARTY_NOTICES.txt" "${THIRD}"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS\${MENUDIR}"
  CreateShortcut "$SMPROGRAMS\${MENUDIR}\${SHORTNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "${LINKDESC}"
  CreateShortcut "$SMPROGRAMS\${MENUDIR}\${GUIDELINK}.lnk" "$INSTDIR\ENETRemote-Guide.html"

  ; Windows 방화벽: 이 프로그램의 들어오는 연결 허용(B는 A의 접속을 받고, A는 차량의 응답을 받음).
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="${RULE_NAME}"'
  Pop $0
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="${RULE_NAME}" dir=in action=allow program="$INSTDIR\${EXE}" enable=yes profile=any'
  Pop $0
  ${If} $0 == 0
    DetailPrint "Windows 방화벽에 허용 규칙을 만들었습니다: ${RULE_NAME}"
  ${Else}
    DetailPrint "방화벽 규칙을 만들지 못했습니다(코드 $0). 프로그램 화면의 '방화벽 허용' 버튼을 누르세요."
  ${EndIf}

  WriteRegStr HKLM "${REGKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${REGKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKLM "${REGKEY}" "Publisher" "ENET 원격 브리지"
  WriteRegStr HKLM "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${REGKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKLM "${REGKEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKLM "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${REGKEY}" "NoRepair" 1
  WriteRegDWORD HKLM "${REGKEY}" "EstimatedSize" 10240
SectionEnd

; 바탕 화면 실행 아이콘은 늘 만듭니다(고를 수 없음, 2026-12-21 사용자 요청). '모든 사용자' 바탕 화면
; (C:\Users\Public\Desktop)에 두어, 표준 사용자 PC에서 다른 관리자 계정으로 권한을 올려 설치해도
; 실제로 쓰는 사람의 바탕 화면에 보이게 합니다. 아이콘 그림은 실행 파일에 든 것(A 차량·B 노트북)을 씁니다.
Section "바탕 화면 실행 아이콘 (필수)" SecDesktop
  SectionIn RO
  ; 설치 없이 실행한 프로그램이 현재 사용자 바탕 화면에 만든 같은 이름의 아이콘(그 실행 파일을 가리킴)이 있으면
  ; 지웁니다. 남겨 두면 같은 이름의 아이콘이 두 개 보입니다.
  SetShellVarContext current
  Delete "$DESKTOP\${SHORTNAME}.lnk"
  SetShellVarContext all
  SetOutPath "$INSTDIR" ; 아이콘의 '시작 위치'
  CreateShortcut "$DESKTOP\${SHORTNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "${LINKDESC}"
  ${If} ${FileExists} "$DESKTOP\${SHORTNAME}.lnk"
    DetailPrint "바탕 화면에 실행 아이콘을 만들었습니다: ${SHORTNAME}"
  ${Else}
    DetailPrint "바탕 화면 아이콘을 만들지 못했습니다. 시작 메뉴의 '${MENUDIR}' 폴더에서 실행하세요."
  ${EndIf}
  ; 바탕 화면이 새 아이콘 그림을 바로 그리도록 알립니다(SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

!if "${ROLE}" == "B"
Section "Windows 시작 시 자동 실행" SecAuto
  ; 지금 로그인한 사용자 기준입니다. 프로그램 화면의 '이 PC 설정'에서도 켜고 끌 수 있습니다.
  SetShellVarContext current
  WriteRegStr HKCU "${RUNKEY}" "${RUN_NAME}" '"$INSTDIR\${EXE}" --background'
SectionEnd
!endif

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "프로그램 파일, 시작 메뉴, 사용 안내, Windows 방화벽 허용 규칙"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "바탕 화면에 실행 아이콘을 만듭니다(제거하면 함께 지워짐)."
!if "${ROLE}" == "B"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "PC를 켜면 작업 표시줄에 작게 실행해 둡니다. 원격으로 이 PC를 쓸 때 편합니다."
!endif
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  SetShellVarContext all
  !insertmacro StopRunning

  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\ENETRemote-Guide.html"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  RMDir "$INSTDIR\.."

  Delete "$SMPROGRAMS\${MENUDIR}\${SHORTNAME}.lnk"
  Delete "$SMPROGRAMS\${MENUDIR}\${GUIDELINK}.lnk"
  RMDir "$SMPROGRAMS\${MENUDIR}"
  Delete "$DESKTOP\${SHORTNAME}.lnk"

  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="${RULE_NAME}"'
  Pop $0

  SetShellVarContext current
!ifdef RUN_NAME
  DeleteRegValue HKCU "${RUNKEY}" "${RUN_NAME}"
!endif
  ; 화면의 '아이콘 만들기'로 현재 사용자 바탕 화면에 만든 아이콘도 지우고, 다음에 설치 없이 실행할 때
  ; 아이콘을 다시 만들 수 있게 표시 파일도 지웁니다(설정은 아래에서 따로 묻습니다).
  Delete "$DESKTOP\${SHORTNAME}.lnk"
  Delete "$APPDATA\ENETRemote\${ICON_MARK}"

  ; 설정(연결 키 등)은 묻고 지웁니다. 조용히 제거(/S)할 때는 남깁니다.
  MessageBox MB_YESNO|MB_ICONQUESTION "이 PC에 저장된 설정(연결 키 등)도 지울까요?$\r$\n다시 설치해서 같은 키로 쓸 예정이면 '아니요'를 누르세요." /SD IDNO IDNO keep_config
    Delete "$APPDATA\ENETRemote\${CFG_FILES}"
!if "${ROLE}" == "B"
    Delete "$APPDATA\ENETRemote\b_identity.pem"
!endif
    RMDir "$APPDATA\ENETRemote"
  keep_config:

  DeleteRegKey HKLM "${REGKEY}"
SectionEnd
