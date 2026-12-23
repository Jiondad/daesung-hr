"""Read-only Oracle contract discovery. No outbox access or DDL/DML."""
from __future__ import annotations

import argparse
import getpass
import json
import re
import sys
import warnings
from collections import defaultdict
from pathlib import Path

from worker import CODEBOOK, FIELDS, schema_name

TABLES = {
    "E_DILDAY": tuple(c.upper() for c in FIELDS),
    "E_DILIG": ("CD_DILIG", "FG_MONEY"),
    "CALENDAR": ("DAYS", "HOLIDAY_CLS", "DAY_NO"),
    "E_DAY": ("BAS_DATE", "EMP_CD"),
}
TEXT = {"VARCHAR2", "VARCHAR", "CHAR", "NVARCHAR2", "NCHAR"}
WIDTH = {"DT_YYMM": 6, "DT_DAY": 8, "CD_EMP": 6, "CD_DILIG": 2, "FG_WORK": 1,
         "FG_PENAL": 1, "FG_MONEY": 1, "E_DESCR": 100, "USER_ID": 6,
         "USE_DATE": 14, "WEEK_CLS": 1, "INPUT_CLS": 1}
KEYS = (("E_DILDAY","DT_DAY"), ("E_DILDAY","DT_YYMM"), ("E_DILDAY","CD_EMP"),
        ("E_DAY","BAS_DATE"), ("E_DAY","EMP_CD"), ("CALENDAR","DAYS"), ("E_DILIG","CD_DILIG"))


def safe_error(exc):
    """Never emit a driver error message, connect descriptor, user or password."""
    for arg in getattr(exc, "args", ()):
        code = getattr(arg, "full_code", "")
        if re.fullmatch(r"(?:ORA|DPY|DPI)-[0-9]{4,5}", str(code)):
            return str(code)
    return "PREFLIGHT_ERROR"


def scan(connection, owner: str) -> dict:
    """Explicit read-only transaction, fixed queries on dictionary/codebook only."""
    owner = schema_name(owner)
    report = {
        "state": "READ_ONLY_DIAGNOSIS",
        "db_version": str(connection.version),
        "dispatch_enabled": False,
        "insert_executed": False,
        "commit_executed": False,
        "findings": [],
    }
    findings = report["findings"]
    cur = connection.cursor()
    try:
        cur.execute("SET TRANSACTION READ ONLY")
        binds = {"owner": owner}
        cur.execute("""SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE,DATA_LENGTH,CHAR_LENGTH,
                         CHAR_USED,NULLABLE,DEFAULT_LENGTH
                       FROM ALL_TAB_COLUMNS WHERE OWNER=:owner
                       AND TABLE_NAME IN ('E_DILDAY','E_DILIG','CALENDAR','E_DAY',
                                          'HR_ATTENDANCE_RECEIPT')
                       ORDER BY TABLE_NAME,COLUMN_ID""", binds)
        rows = cur.fetchall()
        columns = {(t,c): {"name":c, "type":typ, "bytes":size, "chars":chars,
                          "length_mode":mode, "nullable":nullable=="Y", "has_default":bool(default)}
                   for t,c,typ,size,chars,mode,nullable,default in rows}
        report["tables"] = {t: [dict(columns[t,c]) for c in expected if (t,c) in columns]
                            for t,expected in TABLES.items()}
        missing = [t+"."+c for t,expected in TABLES.items() for c in expected if (t,c) not in columns]
        if missing: findings.append({"severity":"hold","code":"MISSING_COLUMNS","fields":missing})
        incompatible = [t+"."+c for t,c in KEYS if (t,c) in columns and columns[t,c]["type"] not in TEXT]
        if incompatible: findings.append({"severity":"hold","code":"KEY_TYPE_MISMATCH","fields":incompatible})
        # Check required byte capacity and NCHAR/CHAR differences before ANY real write.
        short = []
        for name, minimum in WIDTH.items():
            info = columns.get(("E_DILDAY", name))
            if info and info["type"] in TEXT and (info["bytes"] or 0)<minimum:
                short.append(name)
        if short: findings.append({"severity":"hold","code":"COLUMN_TOO_SHORT","fields":short})
        desc = columns.get(("E_DILDAY","E_DESCR"))
        if desc and desc["type"] not in ("VARCHAR2","VARCHAR","NVARCHAR2"):
            findings.append({"severity":"hold","code":"DESCRIPTION_TYPE_REVIEW"})
        extra = sorted(c for (t,c),info in columns.items() if t=="E_DILDAY" and c not in TABLES[t] and not info["nullable"] and not info["has_default"])
        if extra: findings.append({"severity":"hold","code":"OTHER_REQUIRED_COLUMNS_REVIEW","fields":extra})
        # Owner, index and constraint names are used internally but not placed in the report.
        cur.execute("""SELECT C.TABLE_NAME,C.CONSTRAINT_NAME,C.CONSTRAINT_TYPE,C.STATUS,
                         C.VALIDATED,K.COLUMN_NAME,K.POSITION
                       FROM ALL_CONSTRAINTS C JOIN ALL_CONS_COLUMNS K
                       ON C.OWNER=K.OWNER AND C.CONSTRAINT_NAME=K.CONSTRAINT_NAME
                       WHERE C.OWNER=:owner AND C.TABLE_NAME IN ('E_DILDAY','E_DAY')
                       AND C.CONSTRAINT_TYPE IN ('P','U')
                       ORDER BY C.TABLE_NAME,C.CONSTRAINT_NAME,K.POSITION""", binds)
        constraints = defaultdict(list)
        for table, name, typ, status, validated, col, pos in cur.fetchall():
            constraints[(table,name,typ,status,validated)].append(col)
        report["keys"] = [{"table":t,"type":typ,"status":status,"validated":validated,"columns":cols}
                          for (t,_,typ,status,validated),cols in constraints.items()]
        cur.execute("""SELECT I.TABLE_NAME,I.INDEX_NAME,I.UNIQUENESS,I.STATUS,K.COLUMN_NAME,K.COLUMN_POSITION
                       FROM ALL_INDEXES I JOIN ALL_IND_COLUMNS K
                         ON I.OWNER=K.INDEX_OWNER AND I.INDEX_NAME=K.INDEX_NAME
                       WHERE I.TABLE_OWNER=:owner AND I.TABLE_NAME IN ('E_DILDAY','E_DAY')
                       ORDER BY I.TABLE_NAME,I.INDEX_NAME,K.COLUMN_POSITION""", binds)
        indexes=defaultdict(list)
        for table,name,unique,status,col,pos in cur.fetchall():
            indexes[(table,name,unique,status)].append(col)
        report["indexes"]=[{"table":t,"unique":u,"status":s,"columns":cols}
                           for (t,_,u,s),cols in indexes.items()]
        for table, key in (("E_DILDAY", {"DT_DAY","CD_EMP"}),("E_DAY", {"BAS_DATE","EMP_CD"})):
            if not any(i["table"]==table and i["status"]=="VALID" and set(i["columns"][:2])==key
                       for i in report["indexes"]):
                findings.append({"severity":"review","code":"DUPLICATE_LOOKUP_INDEX_REVIEW","table":table})
        cur.execute("""SELECT COUNT(*) FROM ALL_TRIGGERS WHERE TABLE_OWNER=:owner AND TABLE_NAME='E_DILDAY'
                       AND STATUS='ENABLED' AND TRIGGERING_EVENT LIKE '%INSERT%'""", binds)
        report["enabled_insert_triggers"] = int(cur.fetchone()[0])
        if report["enabled_insert_triggers"]:
            findings.append({"severity":"review","code":"INSERT_TRIGGER_EFFECT_REVIEW"})
        cur.execute("""SELECT PARAMETER,VALUE FROM NLS_DATABASE_PARAMETERS
                       WHERE PARAMETER IN ('NLS_CHARACTERSET','NLS_NCHAR_CHARACTERSET')""")
        report["character_sets"] = dict(cur.fetchall())
        receipt = all(("HR_ATTENDANCE_RECEIPT", c) in columns for c in ("REQUEST_ID","DT_DAY","PAYLOAD_SHA"))
        cur.execute("""SELECT STATUS FROM ALL_OBJECTS WHERE OWNER=:owner
                       AND OBJECT_NAME='HR_BRIDGE_LOCK' AND OBJECT_TYPE='PROCEDURE'""", binds)
        report["bridge_objects"] = {"receipt_columns_visible":receipt, "lock_procedure_valid":cur.fetchall()==[("VALID",)]}
        if all(("E_DILIG", c) in columns for c in TABLES["E_DILIG"]):
            code_binds={"c"+str(i):code for i,code in enumerate(CODEBOOK)}
            placeholders=",".join(":"+k for k in code_binds)
            cur.execute(f"SELECT CD_DILIG,FG_MONEY FROM {owner}.E_DILIG WHERE CD_DILIG IN ({placeholders})",code_binds)
            values=defaultdict(list)
            for code, money in cur.fetchall():
                values[str(code).strip()].append(None if money is None else str(money).strip())
            mismatches=sorted(c for c,v in CODEBOOK.items() if values[c]!=[v])
            report["codebook"]={"expected_count":len(CODEBOOK),"matched_count":len(CODEBOOK)-len(mismatches),"mismatch_codes":mismatches}
            if mismatches: findings.append({"severity":"hold","code":"CODEBOOK_MISMATCH"})
        else:
            report["codebook"]={"state":"not_checked"}
        report["state"] = "CONTRACT_REVIEW_REQUIRED" if any(x["severity"]=="hold" for x in findings) else "READ_ONLY_CONTRACT_COLLECTED"
        return report
    finally:
        try: cur.close()
        finally: connection.rollback()  # No commit, even on a failed diagnostic.


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--report",type=Path,required=True)
    args=ap.parse_args()
    if not sys.stdin.isatty():
        print("Run interactively in a local terminal. Credentials are never accepted via command arguments.")
        return 2
    print("대성스틸 ERP 읽기 전용 사전진단 / 실제 등록 없음")
    print("기존 Oracle 조회용 계정 권장. DSN에는 암호를 포함하지 마세요.")
    conn=None
    report=None
    try:
        import oracledb
        owner=schema_name(input("E_DILDAY 소유 스키마명 (예: ERP): ").strip().upper())
        dsn=input("Oracle 접속 주소 (host:port/service 또는 TNS alias): ").strip()
        user=input("Oracle 조회 계정 ID: ").strip()
        client=input("Oracle Client 폴더 (구형 Oracle Thick 연결용, Thin이면 Enter): ").strip()
        with warnings.catch_warnings():
            warnings.simplefilter("error",getpass.GetPassWarning)
            password=getpass.getpass("Oracle 비밀번호 (화면/파일에 표시하지 않음): ")
        try:
            if client: oracledb.init_oracle_client(lib_dir=client)
            conn=oracledb.connect(user=user,password=password,dsn=dsn,tcp_connect_timeout=10)
        finally:
            del password
        try:
            conn.call_timeout=10000
        except Exception:
            # Some older Thick clients do not support a per-call timeout.
            pass
        report=scan(conn,owner)
    except KeyboardInterrupt:
        print("\n사용자가 중단했습니다. 결과 파일을 새로 저장하지 않았습니다.")
        return 130
    except Exception as e:
        report={"state":"READ_ONLY_DIAGNOSIS_FAILED","error_code":safe_error(e),
                "dispatch_enabled":False,"insert_executed":False,"commit_executed":False}
    finally:
        if conn is not None:
            try: conn.close()
            except Exception: pass
    # Report contains dictionary metadata, not host, DSN, credentials, or employee/attendance records.
    with args.report.open("x",encoding="utf-8") as fp:
        json.dump(report,fp,ensure_ascii=False,indent=2)
        fp.write("\n")
    print("결과:",report["state"])
    print("보고서:",args.report)
    return 0 if report["state"]=="READ_ONLY_CONTRACT_COLLECTED" else 2


if __name__=="__main__":
    raise SystemExit(main())
