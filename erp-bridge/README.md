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

## ERP 조회 모듈(후보, 2026-12-24)

월근태·급여·제증명서 조회는 **기존 쓰기 모듈과 동일한 사내 미들웨어 안의 별도 읽기 워커**로 구현한다. 브라우저/GitHub Pages에서 Oracle 직접 연결하지 않는다. 세 조회 기능은 설치 후에도 초기값 모두 OFF이며, 운영 설정·실제 Oracle 업무 조회 전에 마이크로모스의 조회 계약 및 테스트 환경이 필요하다.

- 월근태: 승인된 신청과 기존 달력은 변경하지 않으며, ERP 실적의 선택 사번·월 스냅샷을 마이홈의 기존 본인확인 화면과 연계한다. 사원 본인 또는 관리자만 접근하고 확인 여부는 기존 실적 fingerprint로 검증한다. 데이터 미수신·미조회는 0으로 대체하지 않는다.
- 급여: 본인의 조회월 및 ERP 공개 확정 자료만 표시. 급여 금액·항목은 재계산하지 않고 ERP 반환값을 사용. 기존 A4 서식은 유지한다.
- 제증명: 본인의 최종결재된 문서에 한해 원천 인사정보를 조회. 용도·제출처·직무 및 주소/생년월일 기재여부는 신청에서 결재하고, ERP의 사번·성명·부서·직위·입퇴사일·필요 시 주소/생년월일·직무를 조회한다. 주민등록번호 전체는 반환 계약에 포함하지 않는다. 별도 퇴직자 발급(관리자 대리 발급) 정책은 미확정.
- 급여·제증명 응답은 브라우저마다 생성되는 RSA-OAEP SHA-256 공개키와 AES-GCM으로 암호화한 뒤 요청자에게 한번만 반환. 원문을 중간 DB에 적재하거나 로그로 출력하지 않는다. 2분 만료, 소진 시 암호문 즉시 삭제. 요청/워커 claim 시 만료 행 삭제; 워커 중단 시에도 만료된 행은 반환되지 않으며 운영에서는 DBA 소유 정기 삭제 작업을 추가할 것을 권장한다. 월근태 스냅샷만 본인확인용으로 마이홈 DB에 보관되며 최신 요청만 반영한다.

### 후보 설치 순서 (격리 테스트 환경 전용)

1. 기존 읽기/쓰기 Oracle 권한을 분리하고, DBA에게 본인·월로 필터링하는 읽기 전용 뷰 또는 SELECT 계약을 요청한다. 기존 쓰기 계정과 조회 계정을 재사용하지 않는다. Oracle 직접 외부 공개 금지.
2. 현재 마이홈의 employee/roles/request/decision/attendance_actuals 객체를 가진 테스트 DB에 `setup/postgres-read.sql` 적용. 생성되는 `hr_erp_reader`는 기본 NOLOGIN이고 전용 함수만 실행한다. DBA가 전용 LOGIN과 비밀번호를 안전하게 설정한다. Supabase API 공개 role에 전용 워커 권한을 부여하지 않는다. 운영 DDL은 이 후보에 포함되지 않는다(자동 migration 없음).
3. 사내 서버에서 기존 Python 가상환경 의존성 설치. 기존 Oracle Client 경로 및 DSN을 유지하고, `ORACLE_READ_USER`, `ORACLE_READ_PASSWORD`, `HR_READ_DATABASE_DSN`(current_user=hr_erp_reader), 인증서 경로(`PGSSLROOTCERT`), `HR_ERP_READ_QUERY_FILE`(사내 전용 SQL JSON 파일)을 설정한다. 암호·SQL·개인정보는 커밋하지 않는다.
4. `python worker.py --read-check`로 설정 및 연결만 확인(Oracle SELECT 1 FROM DUAL, 실제 인사/급여 조회 없음). 이후 격리 실제 데이터 계약 검증 및 보안 검증을 실시한다.
5. 승인 후만 워커 `HR_ERP_READ_ENABLE=YES` 및 `python worker.py --read-run`을 실행하고 테스트 DB의 필요한 `hr_erp_read.settings.enabled` 개별 항목을 켠다. 기존 INSERT 활성화가 승인된 경우에만 `python worker.py --run --with-reads`로 한 프로세스에서 독립 실행 가능. `--run` 단독은 쓰기 전용이고 기존 동작 유지. DB/웹 배포 순서는 테스트 DB 스키마→워커→프런트엔드, 실제 설치 시 화면과 DB 버전 동시 관리.
6. 활성화된 조회 권한을 회수하거나 조회 설정을 false로 변경하면 새 요청 및 응답 전달 차단. 운영 적용 전 실제 월근태/명세서 대조, 공개일·공개여부 검증, 퇴직자·타인 접근, 인증/세션, 동시 사용자와 네트워크 장애 확인.

공급업체가 제공하는 각 SELECT의 결과 alias/bind 계약은 [조회모듈 후보 계약](../docs/erp-read-interface-candidate.md)을 참조한다. 실제 DSSTEEL 테이블과 필드명은 미확정이며 임의 SQL로 대체하지 않는다.
