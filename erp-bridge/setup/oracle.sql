-- CANDIDATE ONLY. DBA executes in ERP table-owner schema after checking existing object names,
-- data types/constraints, Oracle version and lock behavior. Never run at worker startup.
CREATE TABLE HR_ATTENDANCE_RECEIPT (
 REQUEST_ID VARCHAR2(36 BYTE) NOT NULL,
 DT_DAY VARCHAR2(8 BYTE) NOT NULL,
 PAYLOAD_SHA VARCHAR2(64 BYTE) NOT NULL,
 COMMITTED_AT TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
 CONSTRAINT HR_ATTN_RECEIPT_PK PRIMARY KEY (REQUEST_ID, DT_DAY)
);
-- Serialize duplicate checks against both legacy write paths. NOWAIT prevents waiting
-- behind payroll/ERP writes; worker retries. Lock duration must be measured in test ERP.
CREATE OR REPLACE PROCEDURE HR_BRIDGE_LOCK AUTHID DEFINER AS
BEGIN
 LOCK TABLE E_DILDAY IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE E_DAY IN SHARE ROW EXCLUSIVE MODE NOWAIT;
END;
/
-- DBA grants a dedicated bridge account only SELECT on CALENDAR/E_DILIG/E_DILDAY/E_DAY,
-- INSERT on E_DILDAY, SELECT/INSERT on HR_ATTENDANCE_RECEIPT, EXECUTE on HR_BRIDGE_LOCK.
-- No UPDATE, DELETE, DDL or LOCK ANY TABLE. Do not grant DBA role.
