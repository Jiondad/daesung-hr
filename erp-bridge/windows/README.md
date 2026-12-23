# Web/CRM Windows 서버 — ERP 연결 사전진단 (읽기 전용)

설치 대상: 기존 ERP와 통신하는 Web/CRM Windows 서버. 기존 Apache/PHP 및 ERP 서비스와 독립된 미들웨어 프로그램이다. **이번 단계는 등록 서비스 설치/가동이 아니라 Oracle 호환성 진단이다.** Supabase 접근, 전송 대기열 claim, Oracle INSERT/UPDATE/DELETE, COMMIT, 테이블 잠금, DDL, 작업 스케줄러 등록을 하지 않는다.

## 1. 실행
1. GitHub 저장소의 Code → Download ZIP, 사내 Windows 서버의 임시 작업 폴더에 압축을 푼다.
2. Windows에 승인된 Python 3.12가 설치되어 있는지 확인한다 (`py -3.12 --version`).
3. PowerShell에서 압축 해제한 저장소의 `erp-bridge` 폴더로 이동하고 다음 실행:

```powershell
.\windows\Run-Oracle-Preflight.ps1
```

스크립트는 현재 로그인한 사용자의 LOCALAPPDATA 아래 격리 venv를 만들며, 필요 시 별도 동의를 입력한 뒤 Oracle 드라이버 3.3.0을 설치한다. 기존 Web/CRM 앱, ERP 클라이언트, 서버 전역 PATH 또는 설정을 건드리지 않는다. 회사에서 PowerShell 실행을 제한한다면 조직의 정책을 우회하지 말고 관리자 승인 후 아래 수동 명령으로 실행한다.

```powershell
py -3.12 -m venv "$env:LOCALAPPDATA\DaesungHR\oracle-preflight\.venv"
$p = "$env:LOCALAPPDATA\DaesungHR\oracle-preflight\.venv\Scripts\python.exe"
& $p -m pip install oracledb==3.3.0
& $p .\oracle_preflight.py --report "$env:LOCALAPPDATA\DaesungHR\oracle-preflight\oracle-preflight-manual.json"
```

수동 실행은 같은 보고서 파일명으로 덮어쓰지 않는다. 재실행 시 새로운 이름 사용.

## 2. 서버에서만 입력할 정보
- E_DILDAY 테이블의 실제 소유 스키마명
- Oracle 접속 주소: host:port/service_name 또는 기존 TNS alias; SID 환경이면 DBA가 제공한 접속 문자열 사용
- 조회 전용 Oracle 계정과 비밀번호 (비밀번호는 숨김 입력, CLI 인자/파일/채팅/GitHub에 저장하지 않음)
- 필요 시 이미 승인된 Oracle Client 폴더 (구형 Oracle은 연결 전에 Thick 모드를 초기화해야 할 수 있다. 호환 버전·비트수는 DBA 확인)

본 작업에서 DB 서버 주소/계정 암호를 수집하지 않으며, 인터넷에 Oracle 포트를 공개하지 않는다. 서버에 조회 전용 계정이 없다면 DBA에게 진단 권한을 요청한다.

## 3. 보고서 제출
프로그램이 출력하는 `%LOCALAPPDATA%\DaesungHR\oracle-preflight\oracle-preflight-*.json`의 내용만 검토한 후 제출한다. 이 파일에는 DB 버전, 원천 테이블의 컬럼 사양, 중복 조회 인덱스/제약조건, 활성 INSERT 트리거 수, 문자셋, 13종 근태 코드 부합 여부, 브리지 객체 노출 여부가 포함된다. 접속 주소, 스키마 소유자명, 계정 정보, 비밀번호, 임직원 데이터, 개별 근태 데이터는 포함하지 않는다.

- READ_ONLY_CONTRACT_COLLECTED: 조회 완료, 필수 계약의 명백한 불일치를 발견하지 못한 상태. **운영 전송 승인 아님.**
- CONTRACT_REVIEW_REQUIRED: 실제 컬럼·코드 또는 필수 조건 불일치. 결과에 따라 기존 미들웨어 매핑 수정.
- READ_ONLY_DIAGNOSIS_FAILED: 연결 또는 조회 실패. 오류 코드만 저장. 접속·권한 및 구형 클라이언트 확인.

브리지 객체가 아직 없다는 결과는 현재 개발 단계에서는 정상이다. Oracle 실수신·권한·잠금·트리거 영향 및 실제 사내 장비 검증은 후속 작업이다. 모의 진단은 원천 DB의 실제 버전, 문자셋, 컬럼 계약을 확정하지 않는다.

## 구형 ERP 참고
python-oracledb 3.3.0 공식 문서: https://python-oracledb.readthedocs.io/en/v3.3.0/user_guide/connection_handling.html
