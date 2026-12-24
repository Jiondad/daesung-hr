import base64, json, os, sys, tempfile, unittest
from datetime import datetime,timezone
from pathlib import Path
from uuid import uuid4
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from read_worker import *

JOB={"employee_no":"000101","month":"202712"}
def attendance():
    r=dict.fromkeys(ATT_FIELDS);r.update(employee_no="000101",work_date="2027-12-01",clock_in="08:00",clock_out="17:00",late_minutes=0,overtime_hours="1.5")
    return r
def payroll():
    r=dict.fromkeys(PAY_FIELDS);r.update(employee_no="000101",pay_month="202712",pay_date="2027-12-10",published=1,published_at="2025-12-10T00:00:00+00:00",employee_name="synthetic",gross_pay=100,deduction_total=10,net_pay=90,earn_basic=100,deduct_income_tax=10)
    return r
def cert():
    r=dict.fromkeys(CERT_FIELDS);r.update(employee_no="000101",name="synthetic",hire_date="2020-01-01")
    return r
class TestReads(unittest.TestCase):
    def test_attendance(self):
        a=normalized("attendance",[attendance()],JOB)[0]
        self.assertEqual(a["late_minutes"],0);self.assertIsNone(a["early_minutes"]);self.assertEqual(a["overtime_hours"],"1.5")
        for r in [dict(attendance(),employee_no="000102"),dict(attendance(),work_date="2027-11-30"),dict(attendance(),late_minutes=-1),dict(attendance(),clock_in="08:70")]:
            with self.assertRaises(ReadHold):normalized("attendance",[r],JOB)
        with self.assertRaises(ReadHold):normalized("attendance",[attendance(),attendance()],JOB)
    def test_pay(self):
        p=normalized("payroll",[payroll()],JOB)[0]
        self.assertEqual(p["earnings"],[{"label":"기본급","amount":100}]);self.assertEqual(p["net_pay"],90)
        for r in [dict(payroll(),published=0),dict(payroll(),published_at="2099-01-01T00:00:00+00:00"),dict(payroll(),employee_no="000102"),dict(payroll(),pay_month="202711"),dict(payroll(),net_pay=None)]:
            with self.assertRaises(ReadHold):normalized("payroll",[r],JOB)
    def test_cert(self):
        job={"employee_no":"000101","include_address":False,"include_birth_date":False}
        self.assertEqual(normalized("certificate",[cert()],job)[0]["name"],"synthetic")
        for r in [dict(cert(),address="synthetic address"),dict(cert(),birth_date="2000-01-01"),dict(cert(),resident_no="FORBIDDEN"),dict(cert(),termination_date="2019-01-01")]:
            with self.assertRaises(ReadHold):normalized("certificate",[r],job)
        self.assertEqual(normalized("certificate",[dict(cert(),address="synthetic")],dict(job,include_address=True))[0]["address"],"synthetic")
    def test_query_config(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"q.json"
            for sql in ["DELETE FROM a WHERE emp=:employee_no AND m=:month","SELECT * FROM x; DELETE FROM x","SELECT * FROM x WHERE id=:wrong","SELECT * FROM t WHERE emp=:employee_no AND m=:month FOR UPDATE"]:
                p.write_text(json.dumps({"attendance":sql}))
                with self.assertRaises(ReadHold):configured_queries(p)
            p.write_text(json.dumps({"attendance":"SELECT to_char(tm,'HH24:MI') FROM t WHERE emp=:employee_no AND mon=:month"}))
            self.assertEqual(set(configured_queries(p)),{"attendance"})
    def test_read_only_and_binds(self):
        class Cur:
            description=[(k.upper(),) for k in ATT_FIELDS]
            def __init__(self):self.calls=[]
            def execute(self,*a):self.calls.append(a)
            def fetchmany(self,n):return [tuple(attendance()[k] for k in ATT_FIELDS)]
            def close(self):pass
        class Conn:
            def __init__(self):self.c=Cur();self.rolled=False;self.closed=False
            def cursor(self):return self.c
            def rollback(self):self.rolled=True
            def close(self):self.closed=True
        c=Conn();r=OracleReader(lambda:c,{"attendance":"SELECT approved adapter"})
        self.assertEqual(len(r.read(dict(JOB,kind="attendance"))),1)
        self.assertEqual(c.c.calls[0],("SET TRANSACTION READ ONLY",));self.assertEqual(c.c.calls[1][1],{"employee_no":"000101","month":"202712"})
        self.assertTrue(c.rolled and c.closed);self.assertFalse(c.autocommit)
    def test_seal_and_aad(self):
        from cryptography.hazmat.primitives import hashes,serialization
        from cryptography.hazmat.primitives.asymmetric import rsa,padding
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        k=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        pub=base64.b64encode(k.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
        rid=uuid4();value=[{"name":"SYNTHETIC_PRIVATE"}]
        env=seal(rid,pub,value);self.assertNotIn("SYNTHETIC_PRIVATE",json.dumps(env))
        secret=k.decrypt(base64.b64decode(env["key"]),padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))
        dec=lambda aad:AESGCM(secret).decrypt(base64.b64decode(env["iv"]),base64.b64decode(env["ciphertext"]),aad)
        self.assertEqual(json.loads(dec(str(rid).encode())),value)
        with self.assertRaises(Exception):dec(str(uuid4()).encode())
    def test_no_sensitive_result_unencrypted(self):
        class Q:
            def claim(self):return dict(JOB,kind="payroll",id=uuid4(),public_key="invalid")
            def finish(self,*a):raise AssertionError("plaintext sent")
            def fail(self,j,code):self.code=code
        class R:
            def read(self,j):return [{"secret":"synthetic"}]
        q=Q();self.assertTrue(read_step(q,R()));self.assertEqual(q.code,"ENCRYPTION_FAILED")
if __name__=="__main__":unittest.main()
