"""Local-only HR -> Oracle bridge. Default: no dispatch. No employee data in logs."""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import time
from datetime import datetime
from uuid import UUID

LOG = logging.getLogger("hr-erp")
FIELDS = ("dt_yymm", "dt_day", "cd_emp", "cd_dilig", "fg_work", "fg_penal",
          "fg_money", "e_descr", "user_id", "use_date", "week_cls", "input_cls")
CODEBOOK = {"02":"1","03":"0","06":"0","07":"1","08":"0","09":"1",
            "13":"1","14":"0","15":"0","17":"1","19":"0","20":"1","22":"1"}


class Hold(Exception):
    """Deterministic mismatch: no automatic overwrite or retry."""
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                    separators=(",", ":")).encode("utf-8")).hexdigest()


def canonical(request_id, payload):
    try:
        rid = str(UUID(str(request_id)))
        if not isinstance(payload, list) or not payload:
            raise ValueError()
        rows = []
        for raw in payload:
            row = {k: raw[k] for k in FIELDS}
            if str(UUID(str(raw["request_id"]))) != rid or any(not isinstance(v, str) for v in row.values()):
                raise ValueError()
            date = datetime.strptime(row["dt_day"], "%Y%m%d")
            if date.strftime("%Y%m%d") != row["dt_day"] or row["dt_yymm"] != row["dt_day"][:6]:
                raise ValueError()
            if date.isoweekday() > 5 or row["week_cls"] != str(date.isoweekday()+1):
                raise ValueError()
            if not re.fullmatch(r"[0-9]{14}", row["use_date"]): raise ValueError()
            datetime.strptime(row["use_date"], "%Y%m%d%H%M%S")
            if not re.fullmatch(r"[A-Za-z0-9]{1,10}", row["cd_emp"]) or row["user_id"] != row["cd_emp"]:
                raise ValueError()
            if row["fg_money"] != CODEBOOK.get(row["cd_dilig"]) or row["fg_work"] != "0" or row["fg_penal"] != "0" or row["input_cls"] != "Y":
                raise ValueError()
            if not row["e_descr"].strip(): raise ValueError()
            rows.append(row)
        if len({r["dt_day"] for r in rows}) != len(rows) or len({r["cd_emp"] for r in rows}) != 1:
            raise ValueError()
        return rid, sorted(rows, key=lambda row: row["dt_day"])
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
        raise Hold("INVALID_PAYLOAD") from None


def schema_name(value):
    if not re.fullmatch(r"[A-Z][A-Z0-9_]{0,29}", value):
        raise ValueError("Invalid Oracle owner")
    return value


def row_matches(actual, expected):
    return len(actual)==len(FIELDS) and all(
        (str(v) if key=="e_descr" else str(v).rstrip()) == expected[key]
        for key,v in zip(FIELDS,actual)
    )


class Oracle:
    def __init__(self, connect, owner):
        self.connect = connect
        self.owner = schema_name(owner)

    def submit(self, request_id, payload):
        rid, rows = canonical(request_id, payload)
        owner = self.owner
        cols = ",".join(k.upper() for k in FIELDS)
        binds = ",".join(":"+k for k in FIELDS)
        con = self.connect()
        try:
            con.autocommit = False
            cur = con.cursor()
            try:
                # DBA-installed definer procedure; no broad LOCK ANY TABLE privilege.
                cur.callproc(owner+".HR_BRIDGE_LOCK")
                for row in rows:
                    key = {"rid": rid, "day": row["dt_day"]}
                    cur.execute(f"SELECT PAYLOAD_SHA FROM {owner}.HR_ATTENDANCE_RECEIPT WHERE REQUEST_ID=:rid AND DT_DAY=:day", key)
                    receipts = cur.fetchall()
                    lookup = {"day":row["dt_day"], "emp":row["cd_emp"]}
                    cur.execute(f"SELECT {cols} FROM {owner}.E_DILDAY WHERE DT_DAY=:day AND CD_EMP=:emp", lookup)
                    existing = cur.fetchall()
                    digest = sha(row)
                    if receipts:
                        if len(receipts)!=1 or str(receipts[0][0]).strip()!=digest or len(existing)!=1 or not row_matches(existing[0], row):
                            raise Hold("RECEIPT_MISMATCH")
                        continue
                    # Existing manual / different groupware row / payroll actual: never replace.
                    if existing: raise Hold("E_DILDAY_EXISTS")
                    cur.execute(f"SELECT 1 FROM {owner}.E_DAY WHERE BAS_DATE=:day AND EMP_CD=:emp", lookup)
                    if cur.fetchone() is not None: raise Hold("E_DAY_EXISTS")
                    cur.execute(f"SELECT HOLIDAY_CLS,DAY_NO FROM {owner}.CALENDAR WHERE DAYS=:day", {"day":row["dt_day"]})
                    calendar = cur.fetchall()
                    if len(calendar)!=1 or str(calendar[0][0]).strip()!="0" or str(calendar[0][1]).strip()!=row["week_cls"]:
                        raise Hold("CALENDAR_MISMATCH")
                    cur.execute(f"SELECT FG_MONEY FROM {owner}.E_DILIG WHERE CD_DILIG=:code", {"code":row["cd_dilig"]})
                    codes = cur.fetchall()
                    if len(codes)!=1 or str(codes[0][0]).strip()!=row["fg_money"]:
                        raise Hold("CODEBOOK_MISMATCH")
                    cur.execute("SELECT LENGTHB(:descr) FROM DUAL", {"descr":row["e_descr"]})
                    size = cur.fetchone()[0]
                    if size is None or size>100: raise Hold("DESCRIPTION_BYTE_LIMIT")
                    cur.execute(f"INSERT INTO {owner}.E_DILDAY ({cols}) VALUES ({binds})", row)
                    # Reject triggers that alter the intended values.
                    cur.execute(f"SELECT {cols} FROM {owner}.E_DILDAY WHERE DT_DAY=:day AND CD_EMP=:emp", lookup)
                    inserted = cur.fetchall()
                    if len(inserted)!=1 or not row_matches(inserted[0], row):
                        raise Hold("INSERT_READBACK_MISMATCH")
                    cur.execute(f"INSERT INTO {owner}.HR_ATTENDANCE_RECEIPT (REQUEST_ID,DT_DAY,PAYLOAD_SHA) VALUES (:rid,:day,:digest)", {**key,"digest":digest})
                con.commit()  # atomic: all dates and all receipt rows, or none
            finally:
                cur.close()
        except BaseException:
            try: con.rollback()
            except Exception: pass
            raise
        finally:
            con.close()
        return "ORACLE:"+sha({"request_id":rid,"rows":rows})

    def check(self):
        """Read-only prerequisite probe; no locks, no patient/employee record reads."""
        con=self.connect()
        try:
            cur=con.cursor()
            try:
                cur.execute("SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE FROM ALL_TAB_COLUMNS WHERE OWNER=:owner AND TABLE_NAME IN ('E_DILDAY','E_DILIG','CALENDAR','E_DAY','HR_ATTENDANCE_RECEIPT')", {"owner":self.owner})
                cols={(t,c):typ for t,c,typ in cur.fetchall()}
                required={"E_DILDAY":tuple(k.upper() for k in FIELDS),"E_DILIG":("CD_DILIG","FG_MONEY"),"CALENDAR":("DAYS","HOLIDAY_CLS","DAY_NO"),"E_DAY":("BAS_DATE","EMP_CD"),"HR_ATTENDANCE_RECEIPT":("REQUEST_ID","DT_DAY","PAYLOAD_SHA")}
                if any((table,col) not in cols for table,keys in required.items() for col in keys):
                    raise Hold("ORACLE_SCHEMA_MISSING")
                # String date keys are the supplied legacy contract. DATE/NUMBER requires adaptation.
                for table,col in (("E_DILDAY","DT_DAY"),("E_DILDAY","DT_YYMM"),("E_DILDAY","CD_EMP"),("E_DAY","BAS_DATE"),("E_DAY","EMP_CD"),("CALENDAR","DAYS"),("E_DILIG","CD_DILIG")):
                    if cols[table,col] not in {"VARCHAR2","CHAR","NVARCHAR2","NCHAR"}:
                        raise Hold("ORACLE_KEY_TYPE_MISMATCH")
                cur.execute("SELECT STATUS FROM ALL_OBJECTS WHERE OWNER=:owner AND OBJECT_NAME='HR_BRIDGE_LOCK' AND OBJECT_TYPE='PROCEDURE'",{"owner":self.owner})
                if cur.fetchall()!=[("VALID",)]: raise Hold("ORACLE_LOCK_NOT_READY")
            finally: cur.close()
        finally: con.close()


class Queue:
    def __init__(self, con): self.con=con
    def _one(self, sql, args=()):
        # End the PG transaction (including claim) BEFORE Oracle I/O.
        with self.con.transaction():
            with self.con.cursor() as cur:
                cur.execute(sql,args)
                return cur.fetchone()
    def claim(self, cutoff):
        return self._one("SELECT * FROM hr_work.bridge_claim(%s::timestamptz)",(cutoff,))
    def finish(self, rid, token, receipt):
        return self._one("SELECT hr_work.bridge_finish(%s,%s,%s)",(rid,token,receipt))[0]
    def fail(self, rid, token, code, blocked):
        return self._one("SELECT hr_work.bridge_fail(%s,%s,%s,%s)",(rid,token,code,blocked))[0]
    def check(self):
        row=self._one("""select current_user='hr_erp_bridge',
          has_function_privilege(current_user,'hr_work.bridge_claim(timestamptz)','EXECUTE'),
          has_function_privilege(current_user,'hr_work.bridge_finish(uuid,uuid,text)','EXECUTE'),
          has_function_privilege(current_user,'hr_work.bridge_fail(uuid,uuid,text,boolean)','EXECUTE'),
          not has_table_privilege(current_user,'hr_work.erp_outbox','SELECT,INSERT,UPDATE,DELETE'),
          not has_table_privilege(current_user,'public.employees','SELECT,INSERT,UPDATE,DELETE')""")
        if not all(row): raise Hold("PG_ROLE_NOT_READY")


def step(queue, oracle, cutoff):
    job=queue.claim(cutoff)
    if job is None: return False
    rid,token,payload=job
    try:
        receipt=oracle.submit(rid,payload)
    except Hold as e:
        queue.fail(rid,token,e.code,True)
        LOG.warning("ERP held: %s",e.code)
    except Exception:
        # Connection loss / commit outcome unknown. Never mark delivered, retry via receipts.
        queue.fail(rid,token,"ORACLE_RETRY",False)
        LOG.warning("ERP retry scheduled")
    else:
        # If this ACK fails, do not call fail: next lease reads Oracle receipts.
        ok=queue.finish(rid,token,receipt)
        LOG.info("ERP committed and acknowledged" if ok else "ERP committed; acknowledgement superseded")
    return True


def main():
    parser=argparse.ArgumentParser()
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check",action="store_true")
    group.add_argument("--run",action="store_true")
    group.add_argument("--read-check",action="store_true")
    group.add_argument("--read-run",action="store_true")
    parser.add_argument("--with-reads",action="store_true",help="Run independent read worker alongside existing INSERT loop")
    args=parser.parse_args()
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    if args.read_check or args.read_run:
        from read_worker import run_reader,ReadHold
        try:return run_reader(check=args.read_check)
        except (ReadHold,KeyError,OSError,ValueError):
            LOG.error("ERP read configuration unavailable");return 2
    if args.with_reads and not args.run:parser.error("--with-reads requires --run")
    if args.run and os.getenv("HR_ERP_ENABLE")!="YES":
        parser.error("Dispatch disabled. Explicit HR_ERP_ENABLE=YES required.")
    cutoff=None
    if args.run:
        cutoff=datetime.fromisoformat(os.environ["HR_ERP_NOT_BEFORE"])
        if cutoff.utcoffset() is None: parser.error("Cutoff requires timezone")
    # Import only for actual local execution; synthetic tests need no driver/network.
    import psycopg
    import oracledb
    if os.getenv("ORACLE_CLIENT_LIB_DIR"):
        oracledb.init_oracle_client(lib_dir=os.environ["ORACLE_CLIENT_LIB_DIR"])
    def oracle_connect():
        conn=oracledb.connect(user=os.environ["ORACLE_USER"],password=os.environ["ORACLE_PASSWORD"],dsn=os.environ["ORACLE_DSN"])
        conn.call_timeout=10000
        return conn
    oracle=Oracle(oracle_connect,os.environ["ORACLE_OWNER"])
    if args.with_reads:
        if os.getenv("HR_ERP_READ_ENABLE")!="YES":parser.error("--with-reads requires HR_ERP_READ_ENABLE=YES")
        from read_worker import run_reader
        import threading
        def background_reader():
            try:run_reader()
            except Exception:LOG.error("ERP read module stopped; INSERT module unchanged")
        threading.Thread(target=background_reader,name="erp-read",daemon=True).start()
    while True:
        try:
            with psycopg.connect(os.environ["HR_DATABASE_DSN"],sslmode="verify-full",connect_timeout=10,autocommit=True) as con:
                queue=Queue(con)
                queue.check()
                oracle.check()
                if args.check:
                    LOG.info("Read-only prerequisite checks passed; no transfer")
                    return
                LOG.info("ERP bridge ready")
                while True:
                    if not step(queue,oracle,cutoff): time.sleep(1)
        except Hold as e:
            LOG.error("Bridge configuration held: %s",e.code)
            return 2
        except Exception:
            # Do not print driver messages containing DSNs, employee numbers, or reasons.
            LOG.error("Bridge connection or ACK unavailable")
            if args.check: return 2
            time.sleep(10)


if __name__=="__main__":
    raise SystemExit(main())

