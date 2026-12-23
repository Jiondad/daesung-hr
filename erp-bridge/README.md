# 대성스틸 HR → Oracle ERP 자동 전송 후보
상태: **미설치 / 운영 비활성**. 기존 HR 서버와 ERP 기존 레코드 변경 없음. GitHub Pages 배포 경로와 분리되어 있다.

## 흐름
최종결재의 기존 `hr_work.erp_outbox` 트랜잭션 재사용 → 사내 상주 Python 프로그램(유휴 1초 폴링) → private `pending_erp_attendance` 일별 스냅샷 → ERP 검증과 `E_DILDAY` INSERT → Oracle COMMIT → HR 전송완료. 제증명서/미승인은 제외. 수기 INPUT_CLS=N 레코드 삭제·수정 안 함. 승인 클릭에 추가 승인이나 전송 버튼은 필요 없다. 네트워크 왕복/부하에 따라 실제 지연은 달라질 수 있다.

- 코드/요일/휴일, E_DILDAY와 E_DAY 동일 사번·일자, E_DILIG FG_MONEY, Oracle LENGTHB 사유 100Byte 확인. 선행 0 유지. INPUT_CLS=Y, FG_WORK=FG_PENAL=0.
- 전체 요청의 모든 일자와 Oracle 수신 영수증을 하나의 거래로 COMMIT. request_id+dt_day PK 및 원문 필드 SHA-256. COMMIT 응답 유실 또는 HR ACK 유실 시 동일 영수증과 기존 행의 정확한 매핑 대조 후 성공 ACK; 임의 새 INSERT 없음.
- 전송 중 기존 ERP 수기 입력과의 경쟁은 DBA 검토한 잠금 프로시저로 두 테이블을 잠깐 직렬화한다. NOWAIT 충돌 시 30초 후 재시도. 실제 업무 DB에서는 잠금 범위/일괄일수/동시 수기입력/성능 측정 후 승인. 원천 테이블 사양이 다르면 후보 수정 필요.
- 확정적 중복/휴일/코드/바이트/영수증 불일치는 보류, 관리자/ERP 담당자가 확인. 네트워크 등 미확정 오류는 30초 후 재시도, 임대 3분 만료 후 복구. 전송 시작 이후에는 HR 취소 차단(ERP 취소/삭제 연계는 별도 검증). 기존 수기 또는 이미 전송된 기록은 자동 삭제하지 않음.
- 큐 시작 기준시각 필수: 과거 승인 건을 임의 재생하지 않음. 기존 승인 건 포함 여부는 별도 결정.

## 설치 순서 (운영에서는 아직 실행하지 말 것)
1. 사내망의 **항상 켜진 Windows 서버 또는 NAS/리눅스 호스트** 선택. ERP Oracle 버전, 테이블 소유자, 접속 DSN(호스트·포트·SERVICE_NAME/SID), 코드표 및 실제 컬럼 타입 확인. 계정 비밀번호는 채팅/GitHub가 아닌 사내 OS 비밀 저장소에 등록. Oracle 포트를 인터넷에 열지 않는다.
2. 테스트 ERP Oracle 및 별도 테스트 Postgres에 `setup/oracle.sql` / `setup/postgres.sql`을 적용(실제 운영에는 아직 적용하지 않음). Oracle 설치는 DBA 소유 스키마에서 수행하고 전송 계정에는 SQL 주석에 기재된 최소 권한만 부여. Postgres 새 role은 NOLOGIN으로 시작; DBA가 비밀번호를 로컬 설정하여 LOGIN으로 바꾸기 전에는 연결 불가. HR login role은 해당 세 함수만 실행, 공개 REST 권한 부여 없음.
3. Python 3.12 환경으로 `python -m venv .venv` 후 가상환경의 python에서 `pip install -r requirements.txt`. Oracle 11g/구형 서버는 호환 Instant Client의 Thick 모드와 접속 프로토콜을 별도 확인. PostgreSQL은 인증서 검증(verify-full); Supabase 연결 방식/CA 및 풀러 세션 옵션을 현장 검증한다.
4. OS 보안 환경변수: HR_DATABASE_DSN(전용 role 사용자, 암호 포함 연결 문자열), PGSSLROOTCERT(CA 경로), ORACLE_DSN, ORACLE_USER, ORACLE_PASSWORD, ORACLE_OWNER(대문자 schema), 필요 시 ORACLE_CLIENT_LIB_DIR. `python worker.py --check`는 읽기 전용 연결/스키마/권한 점검이고 INSERT/claim 없음. DB 접속 시 실제 인증서 검증 필수. read-only check는 DML 권한·잠금 효과·문자셋을 모두 보증하지 않음.
5. 합성 시험 승인 후 실제 테스트 ERP에서 1일/여러일, 기존 수기 중복, 장애 및 재전송, Oracle commit 후 HR ACK 단절, 취소 경쟁, 31일 성능을 검증. ERP 담당자와 비교 조회 후 운영 배포를 승인받는다.
6. 운영 기동 시에만 HR_ERP_ENABLE=YES, HR_ERP_NOT_BEFORE=명시적인 ISO8601 KST 기준시각을 환경에 설정. `python worker.py --run`. 서비스로 등록 및 로그 순환/재시작 구성. 기본 기동은 전송 금지. 프로세스 종료/ENABLE 제거로 신규 전송 중단. 이미 완료된 ERP 행은 자동 되돌리지 않는다.

## 검증 / 운영 제한
`python -m unittest discover -s tests -v`는 합성 Oracle 거래 모형 검증. GitHub Actions는 별도의 PostgreSQL 컨테이너에서 전용 role·취소 가드·스냅샷·ACK/재시도 검증. 운영 데이터/크리덴셜은 사용하지 않는다. 실제 Oracle 호출/운영 Supabase 스키마 설치/실제 서비스 설치는 사내망 접근 및 DBA 확정 전 금지. 배포 후 보류/실패 재처리·취소는 영수증과 실제 ERP 행 상태를 먼저 확인하고 관리자 전용 기능으로 확장해야 함. 수기 삭제는 ERP 운영자의 별도 업무.

## Web/CRM Windows 서버 연결 사전진단
설치 대상으로 기존 ERP 연결 Web/CRM Windows 서버를 확정했다. 운영 브리지 설치 전에 [Windows 읽기 전용 진단](windows/README.md)을 실행해 실제 Oracle 버전, 필수 컬럼, 문자셋, 제약/인덱스, 트리거, E_DILIG 13개 코드를 확인한다. `oracle_preflight.py`는 Oracle 조회만 수행하고 기존 전송 모듈이나 Supabase에는 연결하지 않는다. 진단 JSON에는 접속 주소·계정·비밀번호·직원 및 근태 행이 포함되지 않는다. 진단 결과를 확인하기 전에는 설치 SQL이나 상주 서비스를 가동하지 않는다.
