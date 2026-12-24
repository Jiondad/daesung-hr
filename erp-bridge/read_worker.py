"""ERP read-only adapter. Vendor SQL is local, disabled until explicitly provisioned."""
from __future__ import annotations
import base64, calendar, json, logging, os, re, time
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from uuid import UUID

LOG = logging.getLogger("hr-erp-read")
MONTH = re.compile(r"20\d{2}(0[1-9]|1[0-2])\Z")
ATT_MIN = ("late_minutes","early_minutes","out_minutes")
ATT_HOURS = ("overtime_hours","overnight_hours","night_hours","special_15_hours","special_20_hours","special_25_hours")
ATT_FIELDS = ("employee_no","work_date","clock_in","clock_out")+ATT_MIN+ATT_HOURS
EARN = dict(zip(("basic","qualification","knife","op","overtime","overnight","night","special_15","special_20","special_25","annual_leave","tuition","communication","vehicle","meal","other","nontaxable"),
    ("기본급","자격수당","나이프수당","OP수당","연장수당","철야수당","심야수당","1.5 특근수당","2.0 특근수당","2.5 특근수당","연차수당","학자금보조","통신비","차량유지비","식대","기타수당","비과세수당")))
DEDUCT = dict(zip(("income_tax","local_tax","health","long_care","health_adjustment","pension","employment","employment_adjustment","club","family","goods","other_1","other_2","year_end_income","year_end_local"),
    ("근로소득세","지방세","건강보험료","장기요양보험료","건강보험료정산분","국민연금","고용보험","고용보험정산분","동호회비","경조금","물품대","기타공제1","기타공제2","연말정산소득세","연말정산주민세")))
PAY_NUM = ("opening_leave","used_leave","remaining_leave","work_days","work_hours")+ATT_HOURS+("absence_unpaid_days","gross_pay","taxable_total","nontaxable_total","deduction_total","net_pay")
PAY_FIELDS = ("employee_no","pay_month","pay_date","published","published_at","employee_name","department_name","birth_date","late_early_out")+PAY_NUM+tuple("earn_"+x for x in EARN)+tuple("deduct_"+x for x in DEDUCT)
CERT_FIELDS = ("employee_no","name","department_name","position","hire_date","termination_date","birth_date","address","work_description")
FIELDS = {"attendance":ATT_FIELDS,"payroll":PAY_FIELDS,"certificate":CERT_FIELDS}
BINDS = {"attendance":{"employee_no","month"},"payroll":{"employee_no","month"},"certificate":{"employee_no","include_address","include_birth_date"}}

class ReadHold(Exception):
    def __init__(self, code): self.code=code; super().__init__(code)

def configured_queries(path):
    with open(path,encoding="utf-8") as stream: cfg=json.load(stream)
    if not isinstance(cfg,dict) or not cfg or not set(cfg)<=set(FIELDS): raise ReadHold("INVALID_QUERY_CONFIG")
    for kind,sql in cfg.items():
        # Local DBA-reviewed SELECT only; deliberately conservative. No dynamic SQL from client.
        if not isinstance(sql,str) or len(sql)>30000 or not re.match(r"\s*SELECT\b",sql,re.I) or re.search(r";|--|/\*|\*/|\b(?:INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|TRUNCATE|GRANT|REVOKE|BEGIN|DECLARE|COMMIT|ROLLBACK|EXECUTE|INTO)\b",sql,re.I):
            raise ReadHold("INVALID_QUERY_CONFIG")
        if set(re.findall(r":([A-Za-z_]\w*)", re.sub(r"'(?:''|[^'])*'","''",sql)))!=BINDS[kind]: raise ReadHold("INVALID_QUERY_BINDS")
    return cfg

def day(v, nullable=False):
    if v is None and nullable: return None
    if isinstance(v,datetime): v=v.date()
    if isinstance(v,date): return v.isoformat()
    if not isinstance(v,str): raise ReadHold("INVALID_RESULT")
    try:
        result=date.fromisoformat(v)
        if result.isoformat()!=v: raise ValueError()
        return v
    except ValueError: raise ReadHold("INVALID_RESULT") from None

def clock(v):
    if v is None:return None
    if not isinstance(v,str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",v): raise ReadHold("INVALID_RESULT")
    return v

def num(v, *, integer=False, signed=False):
    if v is None:return None
    if isinstance(v,bool):raise ReadHold("INVALID_RESULT")
    try:
        d=Decimal(str(v))
        if not d.is_finite() or abs(d)>Decimal("99999999999999") or (not signed and d<0) or (integer and d!=d.to_integral_value()) or (not integer and d!=d.quantize(Decimal(".0001"))):
            raise ValueError()
        return int(d) if integer else format(d,"f")
    except (InvalidOperation,ValueError,OverflowError):raise ReadHold("INVALID_RESULT") from None

def txt(v,maxlen,required=False):
    if v is None and not required:return None
    if not isinstance(v,str) or (required and not v.strip()) or len(v)>maxlen or "\x00" in v:raise ReadHold("INVALID_RESULT")
    return v.strip()

def normalized(kind, rows, job):
    employee,month,addr,birth=job["employee_no"],job.get("month"),job.get("include_address",False),job.get("include_birth_date",False)
    if kind not in FIELDS or not re.fullmatch(r"[0-9]{6}",employee) or (kind!="certificate" and not MONTH.fullmatch(month or "")): raise ReadHold("INVALID_REQUEST")
    if len(rows)>(31 if kind=="attendance" else 1):raise ReadHold("DUPLICATE_RESULT")
    out=[]
    for row in rows:
        if set(row)!=set(FIELDS[kind]) or row["employee_no"]!=employee:raise ReadHold("RESULT_CONTRACT_MISMATCH")
        if kind=="attendance":
            d=day(row["work_date"])
            if d[:7].replace("-","")!=month:raise ReadHold("RESULT_PERIOD_MISMATCH")
            record={"work_date":d,"clock_in":clock(row["clock_in"]),"clock_out":clock(row["clock_out"])}
            for k in ATT_MIN: 
                record[k]=num(row[k],integer=True)
                if record[k] is not None and record[k]>1440:raise ReadHold("INVALID_RESULT")
            for k in ATT_HOURS:record[k]=num(row[k])
            if any(record[k] is not None and Decimal(record[k])>48 for k in ATT_HOURS):raise ReadHold("INVALID_RESULT")
            out.append(record)
        elif kind=="payroll":
            if row["pay_month"]!=month:raise ReadHold("RESULT_PERIOD_MISMATCH")
            if str(row["published"])!="1":raise ReadHold("NOT_PUBLISHED")
            stamp=row["published_at"]
            if isinstance(stamp,str):
                try:stamp=datetime.fromisoformat(stamp.replace("Z","+00:00"))
                except ValueError:raise ReadHold("INVALID_RESULT") from None
            if not isinstance(stamp,datetime) or stamp.tzinfo is None or stamp>datetime.now(timezone.utc):raise ReadHold("NOT_PUBLISHED")
            details={"pay_month":month[:4]+"-"+month[4:],"employee_name":txt(row["employee_name"],100,True),"department_name":txt(row["department_name"],100),"birth_date":day(row["birth_date"],True),"late_early_out":txt(row["late_early_out"],200)}
            if any(row[k] is None for k in ("gross_pay","deduction_total","net_pay")):raise ReadHold("INVALID_RESULT")
            details.update({k:num(row[k],signed=k in ("remaining_leave","gross_pay","taxable_total","nontaxable_total","deduction_total","net_pay")) for k in PAY_NUM if k!="net_pay"})
            def items(prefix,labels):return [{"label":l,"amount":num(row[prefix+k],integer=True,signed=True)} for k,l in labels.items() if row[prefix+k] is not None]
            out.append({"pay_date":day(row["pay_date"]),"published_at":stamp.isoformat(),"earnings":items("earn_",EARN),"deductions":items("deduct_",DEDUCT),"net_pay":num(row["net_pay"],integer=True,signed=True),"statement_details":details})
        else:
            # Entire resident-registration number is never a contract field.
            if not addr and row["address"] is not None or not birth and row["birth_date"] is not None:raise ReadHold("UNREQUESTED_PERSONAL_DATA")
            hire=day(row["hire_date"]); ended=day(row["termination_date"],True)
            if ended and ended<hire:raise ReadHold("INVALID_RESULT")
            out.append({"employee_no":employee,"name":txt(row["name"],100,True),"department_name":txt(row["department_name"],100),"position":txt(row["position"],100),"hire_date":hire,"termination_date":ended,"birth_date":day(row["birth_date"],True),"address":txt(row["address"],500),"work_description":txt(row["work_description"],1000)})
    if kind=="attendance" and len({r["work_date"] for r in out})!=len(out):raise ReadHold("DUPLICATE_RESULT")
    return sorted(out,key=lambda r:r["work_date"]) if kind=="attendance" else out

class OracleReader:
    def __init__(self,connect,queries):self.connect=connect;self.queries=queries
    def read(self,job):
        kind=job["kind"]
        if kind not in self.queries:raise ReadHold("QUERY_NOT_CONFIGURED")
        args={"employee_no":job["employee_no"]}
        if kind=="certificate":args.update(include_address=int(job["include_address"]),include_birth_date=int(job["include_birth_date"]))
        else:args["month"]=job["month"]
        con=self.connect()
        try:
            con.autocommit=False
            cur=con.cursor()
            try:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute(self.queries[kind],args)
                names=[str(d[0]).lower() for d in cur.description or []]
                if len(names)!=len(set(names)) or set(names)!=set(FIELDS[kind]):raise ReadHold("RESULT_CONTRACT_MISMATCH")
                rows=cur.fetchmany(32 if kind=="attendance" else 2)
                return normalized(kind,[dict(zip(names,r)) for r in rows],job)
            finally:cur.close()
        finally:
            try:con.rollback()
            finally:con.close()

def seal(job_id,public_key,result):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa,padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    try:
        key=serialization.load_der_public_key(base64.b64decode(public_key,validate=True))
        if not isinstance(key,rsa.RSAPublicKey) or key.key_size!=2048 or key.public_numbers().e!=65537:raise ValueError()
        secret=AESGCM.generate_key(bit_length=256); nonce=os.urandom(12)
        payload=json.dumps(result,ensure_ascii=False,separators=(",",":")).encode("utf-8")
        if len(payload)>65536:raise ValueError()
        cipher=AESGCM(secret).encrypt(nonce,payload,str(UUID(str(job_id))).encode("ascii"))
        wrapped=key.encrypt(secret,padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))
        enc=lambda x:base64.b64encode(x).decode("ascii")
        return {"key":enc(wrapped),"iv":enc(nonce),"ciphertext":enc(cipher)}
    except (ValueError,TypeError):raise ReadHold("ENCRYPTION_FAILED") from None

class ReadQueue:
    def __init__(self,con):self.con=con
    def one(self,sql,params=()):
        with self.con.transaction():
            with self.con.cursor() as cur:
                cur.execute(sql,params);return cur.fetchone()
    def check(self):
        row=self.one("""SELECT current_user='hr_erp_reader',
          has_function_privilege(current_user,'hr_erp_read.claim()','EXECUTE'),
          has_function_privilege(current_user,'hr_erp_read.finish(uuid,uuid,jsonb,text)','EXECUTE'),
          has_function_privilege(current_user,'hr_erp_read.fail(uuid,uuid,text)','EXECUTE'),
          not has_table_privilege(current_user,'hr_erp_read.jobs','SELECT,INSERT,UPDATE,DELETE'),
          not has_table_privilege(current_user,'public.employees','SELECT,INSERT,UPDATE,DELETE'),
          not has_table_privilege(current_user,'hr_work.erp_outbox','SELECT,INSERT,UPDATE,DELETE')""")
        if not row or not all(row):raise ReadHold("READ_ROLE_NOT_READY")
    def claim(self):
        row=self.one("SELECT * FROM hr_erp_read.claim()")
        if row is None:return None
        return dict(zip(("id","token","kind","employee_no","month","include_address","include_birth_date","public_key"),row))
    def finish(self,job,payload,state):
        return self.one("SELECT hr_erp_read.finish(%s,%s,%s::jsonb,%s)",(job["id"],job["token"],json.dumps(payload,ensure_ascii=False),state))[0]
    def fail(self,job,code):
        return self.one("SELECT hr_erp_read.fail(%s,%s,%s)",(job["id"],job["token"],code))[0]

def read_step(queue,reader):
    job=queue.claim()
    if job is None:return False
    try:
        data=reader.read(job)
        payload=data if job["kind"]=="attendance" or not data else seal(job["id"],job["public_key"],data)
        queue.finish(job,payload,"ready" if data else "no_data")
    except ReadHold as exc:
        queue.fail(job,exc.code);LOG.warning("ERP read held: %s",exc.code)
    except Exception:
        queue.fail(job,"ERP_READ_FAILED");LOG.warning("ERP read failed; retry by new request")
    return True

def run_reader(check=False):
    # Different database login and Oracle read-only credentials from INSERT module.
    # The DBA query file never belongs in the public repository.
    if not check and os.getenv("HR_ERP_READ_ENABLE")!="YES":raise ReadHold("READ_DISABLED")
    queries=configured_queries(os.environ["HR_ERP_READ_QUERY_FILE"])
    import psycopg, oracledb
    if os.getenv("ORACLE_CLIENT_LIB_DIR") and not oracledb.is_thin_mode():pass
    elif os.getenv("ORACLE_CLIENT_LIB_DIR"):oracledb.init_oracle_client(lib_dir=os.environ["ORACLE_CLIENT_LIB_DIR"])
    def connect():
        con=oracledb.connect(user=os.environ["ORACLE_READ_USER"],password=os.environ["ORACLE_READ_PASSWORD"],dsn=os.environ["ORACLE_DSN"])
        con.call_timeout=10000;return con
    reader=OracleReader(connect,queries)
    while True:
        try:
            with psycopg.connect(os.environ["HR_READ_DATABASE_DSN"],sslmode="verify-full",connect_timeout=10,autocommit=True) as con:
                q=ReadQueue(con);q.check()
                if check:
                    c=connect()
                    try:
                        cur=c.cursor()
                        try:cur.execute("SET TRANSACTION READ ONLY");cur.execute("SELECT 1 FROM DUAL");cur.fetchone()
                        finally:cur.close()
                    finally:c.rollback();c.close()
                    LOG.info("READ configuration/connectivity checked; vendor result contract still requires staging test")
                    return 0
                while True:
                    if not read_step(q,reader):time.sleep(1)
        except ReadHold:raise
        except Exception:
            LOG.error("ERP read connection unavailable")
            if check:return 2
            time.sleep(5)
