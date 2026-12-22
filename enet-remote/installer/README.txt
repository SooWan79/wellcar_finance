ENET 원격 브리지 {{VERSION}}
===========================

E-SYS가 없는 차량 옆 PC(A)와 E-SYS가 있는 PC(B)를 이어,
B의 E-SYS로 A에 ENET 케이블로 연결된 BMW 차량을 코딩하게 해 주는 프로그램입니다.
ToDesk·AnyDesk는 B의 화면을 보는 데 쓰고, 차량 통신은 이 프로그램이 따로 전달합니다.

들어 있는 파일
  ENETRemote-A-Setup.exe   차량 옆 PC(A, ENET 케이블을 꽂는 PC)에 설치
  ENETRemote-B-Setup.exe   E-SYS가 설치된 PC(B)에 설치
  ENETRemote-Guide.html    설치·사용 매뉴얼(먼저 읽어 주세요)
{{MANUAL_PDF}}
  portable\A, portable\B   설치 없이 바로 실행하는 파일(설치 프로그램을 쓸 수 없을 때).
                           압축을 모두 푼 뒤 실행하면 처음 한 번 바탕 화면 아이콘을 스스로 만듭니다.
  practice\                차 없이 A·B 연결을 미리 확인하는 연습용 가상 차량(매뉴얼 10장)
  THIRD_PARTY_NOTICES.txt  포함된 오픈소스 라이선스

빠른 순서
  1. B PC에 B를 설치 → 바탕 화면의 'ENET 원격 브리지 B (E-SYS측)' 아이콘으로 실행 → 화면의 '연결 키'를 복사합니다.
  2. A PC에 A를 설치 → 바탕 화면의 'ENET 원격 브리지 A (차량측)' 아이콘으로 실행 → 연결 키를 붙여 넣고 '연결'을 누릅니다.
     (A가 B에 접속할 수 있어야 합니다: 같은 네트워크, Tailscale, 또는 B 쪽 포트포워딩. 매뉴얼 3장)
  3. A PC에 ENET 케이블로 차량을 연결하고 시동(점화)을 켭니다.
  4. B PC의 E-SYS에서 Connection via gateway URL = tcp://127.0.0.1:6801 로 연결합니다.

설치할 때 'Windows의 PC 보호' 창이 뜨면 '추가 정보' → '실행'을 누르세요(서명되지 않은 프로그램이라 뜨는 창).

처음 쓰기 전에 매뉴얼 '부록 A. 실제 PC 두 대로 처음 점검하기'를 한 번 해 주세요.

안전: 배터리 충전기를 연결하고, 원격으로는 코딩만 하세요(플래싱 금지).
