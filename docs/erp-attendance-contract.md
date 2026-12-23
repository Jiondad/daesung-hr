# ERP 근태 등록 계약 (2026-12-23)

사용자 제공 E_DILIG/CALENDAR/E_DILDAY 정의 기준. 운영 포털에서는 아래 13개 코드만 선택하며 17은 오전/오후 반차로 구분한다.

| CD_DILIG | 근태 | FG_MONEY 기대값 | HR 연차 차감 |
|---|---|---:|---:|
| 02 | 연차휴가 | 1 | 1 |
| 03 | 보건휴가 | 0 | 0 |
| 06 | 산재병가 | 0 | 0 |
| 07 | 유급휴가 | 1 | 0 |
| 08 | 무급휴가 | 0 | 0 |
| 09 | 사외근무 | 1 | 0 |
| 13 | 교육/훈련 | 1 | 0 |
| 14 | 휴직 | 0 | 0 |
| 15 | 병가 | 0 | 0 |
| 17 | 오전 반차 | 1 | 0.5 |
| 17 | 오후 반차 | 1 | 0.5 |
| 19 | 육아휴직 | 0 | 0 |
| 20 | 출산유급 | 1 | 0 |
| 22 | 반반차 | 1 | 0.25 |

최종결재에서만 hr_work.erp_outbox에 추가하고 private hr_work.pending_erp_attendance에서 일자별 레코드를 조회한다. `INPUT_CLS='Y'`, FG_WORK/FG_PENAL='0'은 서버에서 고정한다. ERP의 수기 등록 'N'은 변경하지 않는다. 신규 범위는 토·일 및 등록된 휴무일을 제외하고 동일 사번·일자의 진행/승인 근태 중복을 차단한다. 반반차는 0.25일 차감하며 취소 시 복원한다. 기존 기록을 소급 변경하지 않는다.

## Oracle 수신자 계약 (실제 연결 및 수신 테스트 전에는 운영 INSERT 금지)
- 필드: DT_YYMM, DT_DAY, CD_EMP, CD_DILIG, FG_WORK, FG_PENAL, FG_MONEY, E_DESCR, USER_ID, USE_DATE, WEEK_CLS, INPUT_CLS. 사번은 문자열(선행 0 유지), 일자는 YYYYMMDD, 기안시각은 KST YYYYMMDDHH24MISS, 요일은 일요일=1~토요일=7.
- 코드 19(육아휴직)은 실제 ERP 설정에 맞춰 FG_MONEY=0(회사 급여 분류상 무급), 연차 차감 0일로 전송한다.
- FG_MONEY는 E_DILIG에서 해당 CD_DILIG로 조회한다. 전송 대기열 fg_money는 제공받은 코드표의 기대값으로 대조하며 불일치 또는 코드 누락 시 전송을 보류한다. 급여를 HR에서 재산출하지 않는다.
- 대상 ERP에서 CALENDAR.HOLIDAY_CLS='1' 또는 DAY_NO IN ('1','7')는 제외한다. E_DILDAY(DT_DAY,CD_EMP), E_DAY(BAS_DATE,EMP_CD)에 이미 존재하는 경우 삽입하지 않는다. 수기 등록 건은 자동 삭제/덮어쓰기 하지 않는다. 기존 그룹웨어 건의 동일 요청 재전송 여부는 request_id + dt_day 영수증으로 구분한다. 중복/휴일/검증 불일치 시 수신 결과를 별도 기록하고 HR 대기열을 성공으로 표시하지 않는다.
- Oracle 컬럼 타입/문자셋 확인 후 bind parameter 사용. E_DESCR 100 Byte 제한은 실제 Oracle 문자셋 기준 LENGTHB 검증; 초과는 이유와 함께 보류하고 원문을 임의 절단하지 않는다. 사유는 HR에 원문을 보존한다.
- 정상 입력은 Oracle commit 이후에만 HR delivered_at/receipt를 갱신. 동시 등록에 대한 거래 단위 잠금/중복 방지 검증 필수. 다중일자 일부 실패는 일자별 영수증으로 구분해 재처리한다.

Supabase 롤백 통합시험: 14종 선택 라벨, 13코드, 15일별 출력, 모든 필드와 INPUT_CLS, 최종승인 이전 큐 생성 방지, 중복·휴무일·비허용 코드 차단, 증명서 제외, 반반차 0.25 차감/취소 복원 및 월합계 PASS. 운영 ERP DB 연결 및 실제 INSERT/수기 등록 삭제는 실행하지 않았다.
