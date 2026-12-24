# 마이홈 ERP 조회 모듈 개발 후보 — 2026-12-24

**현황:** 공급업체 SELECT 전달 전 인터페이스 및 화면 연결 후보. 실제 테이블·컬럼 이름은 이 문서로 확정하지 않는다. 운영 DB 변경 또는 전송 서비스 등록 없음.

## 데이터 흐름

마이홈 로그인 → 권한/공개/최종승인 조건 확인(서버) → 제한된 조회 요청 큐 → 사내 읽기 전용 Oracle 접속 → 응답 필드 검증 → 마이홈 월근태/급여/제증명 화면. 기존 INSERT 워커와 읽기 워커는 독립. ERP 조회에는 INSERT/UPDATE/DELETE를 실행하지 않는다.

## 마이크로모스 SELECT 계약

사내 로컬 파일에 JSON 객체로 `attendance`, `payroll`, `certificate` 키를 사용하고 값은 검토된 단일 SELECT문 문자열로 구성한다. SQL/계정은 저장소에 올리지 않는다. 설정된 모듈만 테스트 가능. 아래 alias 정확히 일치해야 하고 SQL bind 이름은 사번 등 반드시 그대로 사용한다. Oracle 컬럼명은 마이크로모스가 매핑한다. 사번은 선행 0이 있는 6자리 문자열로 반환한다. 날짜는 DATE 또는 ISO YYYY-MM-DD로, 출퇴근 시각은 HH:MM 문자열, 연월은 YYYYMM 문자열, 시간/금액은 숫자로 반환. 미수신은 NULL, 실제 0은 0. SELECT에 불필요한 개인식별정보 미포함.

### attendance

Bind: `:employee_no`, `:month`

결과 alias:

`employee_no`, `work_date`, `clock_in`, `clock_out`, `late_minutes`, `early_minutes`, `out_minutes`, `overtime_hours`, `overnight_hours`, `night_hours`, `special_15_hours`, `special_20_hours`, `special_25_hours`

### payroll

Bind: `:employee_no`, `:month`

결과 alias:

`employee_no`, `pay_month`, `pay_date`, `published`, `published_at`, `employee_name`, `department_name`, `birth_date`, `late_early_out`, `opening_leave`, `used_leave`, `remaining_leave`, `work_days`, `work_hours`, `overtime_hours`, `overnight_hours`, `night_hours`, `special_15_hours`, `special_20_hours`, `special_25_hours`, `absence_unpaid_days`, `gross_pay`, `taxable_total`, `nontaxable_total`, `deduction_total`, `net_pay`, `earn_basic`, `earn_qualification`, `earn_knife`, `earn_op`, `earn_overtime`, `earn_overnight`, `earn_night`, `earn_special_15`, `earn_special_20`, `earn_special_25`, `earn_annual_leave`, `earn_tuition`, `earn_communication`, `earn_vehicle`, `earn_meal`, `earn_other`, `earn_nontaxable`, `deduct_income_tax`, `deduct_local_tax`, `deduct_health`, `deduct_long_care`, `deduct_health_adjustment`, `deduct_pension`, `deduct_employment`, `deduct_employment_adjustment`, `deduct_club`, `deduct_family`, `deduct_goods`, `deduct_other_1`, `deduct_other_2`, `deduct_year_end_income`, `deduct_year_end_local`

### certificate

Bind: `:employee_no`, `:include_address`, `:include_birth_date`

결과 alias:

`employee_no`, `name`, `department_name`, `position`, `hire_date`, `termination_date`, `birth_date`, `address`, `work_description`

- attendance: 하루 최대 1개, 한 달 31개 이하. 지각·조퇴·외출은 원천 분, 연장/철야/심야/특근은 시간 단위. 월근태 화면 표시는 기존 로직으로 환산.
- payroll: 월당 0~1개. `published=1` 및 시간대 정보가 있는 `published_at`이 현재 이전이어야 한다. 공급업체 SQL에서 미공개자료 자체를 제외한다. 지급/공제/실지급 및 과세/비과세 총액은 ERP 확정값.
- certificate: 사원당 0~1개. 주소, 생년월일은 승인된 신청의 기재여부 bind가 1일 때만 반환; 그 외 NULL. 주민등록번호 전체 및 다른 직원의 개인정보는 반환 금지. ERP의 직무 내용이 있으면 반환하되 신청한 직무 내용과 불일치하면 확인이 필요하다.

## 검증 및 후속 게이트

합성 Oracle 결과·권한 검증 / 암호화 교차 구현 테스트 / 격리 PostgreSQL 테스트 → 마이크로모스 SQL 및 권한 확정 → 실제 ERP 시험 환경 SELECT(조회/공개/결재 및 출력 대조) → 운영 승인 및 적용. 제증명 주민등록번호 전체 사용이 법적으로 필요한 경우 별도 근거/출력 정책 및 보호대책 확정 후 독립적으로 검토한다. 실제 직원 정보나 운영 SQL은 본 후보에 없다.
