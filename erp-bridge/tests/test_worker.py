import copy
import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from worker import Oracle, Hold, FIELDS, CODEBOOK, canonical, Queue, step

RID="00000000-0000-4000-a000-000000000001"

def row(day="20261230",week="4",code="02"):
    return dict(request_id=RID,dt_yymm="202612",dt_day=day,cd_emp="000101",cd_dilig=code,
                fg_work="0",fg_penal="0",fg_money=CODEBOOK[code],e_descr="테스트",user_id="000101",
                use_date="20261223090000",week_cls=week,input_cls="Y")

class FakeDB:
    def __init__(self):
        self.rows={};self.receipts={};self.actuals=set()
        self.holiday=False;self.mismatch=False;self.bad_readback=False
        self.commit_lost=False;self.inserts=0;self.commits=0
    def connect(self): return Conn(self)

class Conn:
    def __init__(self,db):
        self.db=db;self.rows=copy.deepcopy(db.rows);self.receipts=copy.deepcopy(db.receipts)
    def cursor(self): return Cursor(self)
    def commit(self):
        self.db.rows=self.rows;self.db.receipts=self.receipts;self.db.commits+=1
        if self.db.commit_lost:
            self.db.commit_lost=False
            raise OSError("commit succeeded, response lost")
    def rollback(self): pass
    def close(self): pass

class Cursor:
    def __init__(self,con): self.con=con;self.db=con.db;self.data=[]
    def callproc(self,sql): assert sql=="ERP.HR_BRIDGE_LOCK"
    def execute(self,sql,params):
        self.data=[]
        if sql.startswith("SELECT PAYLOAD_SHA"):
            value=self.con.receipts.get((params["rid"],params["day"]))
            if value: self.data=[(value,)]
        elif sql.startswith("SELECT ") and "FROM ERP.E_DILDAY" in sql:
            value=self.con.rows.get((params["day"],params["emp"]))
            if value: self.data=[tuple(value[k] for k in FIELDS)]
        elif sql.startswith("SELECT 1 FROM ERP.E_DAY"):
            if (params["day"],params["emp"]) in self.db.actuals: self.data=[(1,)]
        elif sql.startswith("SELECT HOLIDAY_CLS"):
            self.data=[("1" if self.db.holiday else "0","4" if params["day"]=="20261230" else "5")]
        elif sql.startswith("SELECT FG_MONEY"):
            value=CODEBOOK[params["code"]]
            self.data=[(("1" if value=="0" else "0") if self.db.mismatch else value,)]
        elif sql.startswith("SELECT LENGTHB"):
            self.data=[(len(params["descr"].encode()),)]
        elif sql.startswith("INSERT INTO ERP.E_DILDAY"):
            assert "VALUES (:dt_yymm,:dt_day,:cd_emp" in sql
            self.db.inserts+=1
            saved=dict(params)
            if self.db.bad_readback: saved["input_cls"]="N"
            self.con.rows[(params["dt_day"],params["cd_emp"])]=saved
        elif sql.startswith("INSERT INTO ERP.HR_ATTENDANCE_RECEIPT"):
            self.con.receipts[(params["rid"],params["day"])]=params["digest"]
        else: raise AssertionError(sql)
    def fetchall(self): return self.data
    def fetchone(self): return self.data[0] if self.data else None
    def close(self): pass

class WorkerTest(unittest.TestCase):
    def setUp(self):
        self.db=FakeDB();self.oracle=Oracle(self.db.connect,"ERP")
    def submit(self,*rows): return self.oracle.submit(RID,list(rows))
    def test_success_and_replay(self):
        first=self.submit(row(),row("20261231","5"))
        self.assertEqual(len(self.db.rows),2);self.assertEqual(len(self.db.receipts),2)
        self.assertEqual(first,self.submit(row(),row("20261231","5")))
        self.assertEqual(self.db.inserts,2)
    def test_lost_commit_response_recovered(self):
        self.db.commit_lost=True
        with self.assertRaises(OSError): self.submit(row())
        self.assertEqual(self.db.inserts,1)
        self.submit(row())
        self.assertEqual(self.db.inserts,1)
    def test_manual_duplicate_second_day_rolls_back_first(self):
        manual=row("20261231","5");manual["input_cls"]="N"
        self.db.rows[("20261231","000101")]=manual
        with self.assertRaisesRegex(Hold,"E_DILDAY_EXISTS"): self.submit(row(),row("20261231","5"))
        self.assertEqual(list(self.db.rows),[("20261231","000101")])
        self.assertEqual(self.db.rows[("20261231","000101")]["input_cls"],"N")
        self.assertFalse(self.db.receipts)
    def test_actual_duplicate(self):
        self.db.actuals.add(("20261230","000101"))
        with self.assertRaisesRegex(Hold,"E_DAY_EXISTS"): self.submit(row())
        self.assertFalse(self.db.rows)
    def test_holiday(self):
        self.db.holiday=True
        with self.assertRaisesRegex(Hold,"CALENDAR_MISMATCH"): self.submit(row())
        self.assertFalse(self.db.rows)
    def test_codebook_mismatch(self):
        self.db.mismatch=True
        with self.assertRaisesRegex(Hold,"CODEBOOK_MISMATCH"): self.submit(row())
    def test_parental_leave_erp_unpaid(self):
        self.assertEqual(CODEBOOK["19"],"0")
        self.submit(row(code="19"))
        actual=self.db.rows[("20261230","000101")]
        self.assertEqual((actual["cd_dilig"],actual["fg_money"],actual["input_cls"]),("19","0","Y"))
    def test_parental_leave_paid_payload_rejected(self):
        r=row(code="19");r["fg_money"]="1"
        with self.assertRaisesRegex(Hold,"INVALID_PAYLOAD"): self.submit(r)
        self.assertEqual(self.db.inserts,0)
    def test_parental_leave_paid_erp_setting_held(self):
        self.db.mismatch=True
        with self.assertRaisesRegex(Hold,"CODEBOOK_MISMATCH"): self.submit(row(code="19"))
        self.assertEqual(self.db.inserts,0)
    def test_byte_limit(self):
        r=row();r["e_descr"]="가"*34
        with self.assertRaisesRegex(Hold,"DESCRIPTION_BYTE_LIMIT"): self.submit(r)
    def test_receipt_payload_change(self):
        self.submit(row());r=row();r["e_descr"]="changed"
        with self.assertRaisesRegex(Hold,"RECEIPT_MISMATCH"): self.submit(r)
        self.assertEqual(self.db.inserts,1)
    def test_receipt_existing_record_deleted(self):
        self.submit(row());self.db.rows.clear()
        with self.assertRaisesRegex(Hold,"RECEIPT_MISMATCH"): self.submit(row())
        self.assertEqual(self.db.inserts,1)
    def test_trigger_readback_mismatch(self):
        self.db.bad_readback=True
        with self.assertRaisesRegex(Hold,"INSERT_READBACK_MISMATCH"): self.submit(row())
        self.assertFalse(self.db.receipts);self.assertFalse(self.db.rows)
    def test_invalid_payload(self):
        for override in ({"input_cls":"N"},{"dt_day":"20261226","week_cls":"7"},{"cd_dilig":"00"},{"fg_money":"0"},{"cd_emp":"1;DROP"}):
            r=row();r.update(override)
            with self.assertRaises(Hold): self.submit(r)
        with self.assertRaises(Hold): self.submit(row(),row())
        self.assertFalse(self.db.rows)
    def test_queue_ack_only_after_commit_and_unknown_commit_retry(self):
        class Q:
            events=[]
            def claim(s,c): return RID,"token",[row()]
            def finish(s,*a): self.assertEqual(self.db.commits,2);s.events.append("ACK");return True
            def fail(s,*a): s.events.append(a[-2:]);return True
        q=Q();self.db.commit_lost=True
        step(q,self.oracle,None)
        self.assertEqual(q.events,[("ORACLE_RETRY",False)])
        step(q,self.oracle,None)
        self.assertEqual(q.events[-1],"ACK");self.assertEqual(self.db.inserts,1)
    def test_queue_conflict_holds(self):
        self.db.holiday=True
        class Q:
            def claim(s,c): return RID,"token",[row()]
            def finish(s,*a): raise AssertionError("Unexpected success")
            def fail(s,*a): self.assertEqual(a[-2:],("CALENDAR_MISMATCH",True));return True
        step(Q(),self.oracle,None)

if __name__=="__main__": unittest.main()
