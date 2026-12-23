"""Independent read-only diagnostic regression; no live credentials or databases."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from oracle_preflight import TABLES, WIDTH, scan, safe_error
from worker import CODEBOOK


class FakeConnection:
    version = "11.2.0.4.0"

    def __init__(self, *, overrides=None, codes=None):
        self.calls=[]
        self.rolled_back=False
        self.overrides=overrides or {}
        self.codes=list(CODEBOOK.items()) if codes is None else codes

    def cursor(self): return FakeCursor(self)
    def rollback(self): self.rolled_back=True
    def commit(self): raise AssertionError("Preflight must never COMMIT")


class FakeCursor:
    def __init__(self, con): self.con=con;self.rows=[]
    def execute(self, sql, binds=None):
        sql=" ".join(sql.split())
        self.con.calls.append((sql,binds))
        if sql=="SET TRANSACTION READ ONLY": self.rows=[]
        elif "FROM ALL_TAB_COLUMNS" in sql:
            self.rows=[]
            for table, names in TABLES.items():
                for name in names:
                    size=WIDTH.get(name,8)
                    self.rows.append((table,name,"VARCHAR2",size,size,"B","Y",None))
            self.rows=[r for r in self.rows if (r[0],r[1]) not in self.con.overrides]
            self.rows+=list(self.con.overrides.values())
            self.rows=[r for r in self.rows if r is not None]
        elif "FROM ALL_CONSTRAINTS" in sql:
            self.rows=[("E_DILDAY","INTERNAL_KEY","P","ENABLED","VALIDATED","DT_DAY",1),
                       ("E_DILDAY","INTERNAL_KEY","P","ENABLED","VALIDATED","CD_EMP",2)]
        elif "FROM ALL_INDEXES" in sql:
            self.rows=[("E_DILDAY","INTERNAL_IDX","UNIQUE","VALID","DT_DAY",1),
                       ("E_DILDAY","INTERNAL_IDX","UNIQUE","VALID","CD_EMP",2)]
        elif "FROM ALL_TRIGGERS" in sql:
            self.rows=[(0,)]
        elif "FROM NLS_DATABASE_PARAMETERS" in sql:
            self.rows=[("NLS_CHARACTERSET","KO16MSWIN949"),("NLS_NCHAR_CHARACTERSET","AL16UTF16")]
        elif "FROM ALL_OBJECTS" in sql:
            self.rows=[]
        elif "FROM ERP.E_DILIG" in sql:
            self.rows=self.con.codes
            assert set(binds.values())==set(CODEBOOK)
        else:
            raise AssertionError("Unapproved SQL: "+sql)
    def fetchall(self): return list(self.rows)
    def fetchone(self): return self.rows[0]
    def close(self): pass


class PreflightTest(unittest.TestCase):
    def test_existing_legacy_without_bridge_objects(self):
        c=FakeConnection()
        result=scan(c,"ERP")
        self.assertEqual(result["state"],"READ_ONLY_CONTRACT_COLLECTED")
        self.assertEqual(result["codebook"]["matched_count"],13)
        self.assertFalse(result["bridge_objects"]["receipt_columns_visible"])
        self.assertFalse(result["bridge_objects"]["lock_procedure_valid"])
        self.assertFalse(result["dispatch_enabled"])
        self.assertFalse(result["insert_executed"])
        self.assertTrue(c.rolled_back)
        self.assertEqual(c.calls[0][0],"SET TRANSACTION READ ONLY")
        self.assertTrue(all(s.startswith("SELECT ") for s,_ in c.calls[1:]))
        self.assertNotIn("INTERNAL_IDX",str(result))
        self.assertNotIn("INTERNAL_KEY",str(result))
    def test_parental_leave_codebook_value(self):
        self.assertEqual(CODEBOOK["19"],"0")

    def test_mismatch_and_duplicate_codebook(self):
        codes=list(CODEBOOK.items());codes.remove(("02","1"));codes.extend([("02","0"),("17","1")])
        c=FakeConnection(codes=codes)
        r=scan(c,"ERP")
        self.assertEqual(r["state"],"CONTRACT_REVIEW_REQUIRED")
        self.assertEqual(r["codebook"]["mismatch_codes"],["02","17"])
        self.assertFalse(r["dispatch_enabled"])
        self.assertTrue(c.rolled_back)
    def test_oracle_date_and_missing_field(self):
        c=FakeConnection(overrides={("E_DAY","BAS_DATE"):("E_DAY","BAS_DATE","DATE",7,0,None,"N",None),
                                    ("E_DILDAY","INPUT_CLS"):None})
        r=scan(c,"ERP")
        self.assertEqual(r["state"],"CONTRACT_REVIEW_REQUIRED")
        self.assertIn("KEY_TYPE_MISMATCH",[f["code"] for f in r["findings"]])
        self.assertIn("MISSING_COLUMNS",[f["code"] for f in r["findings"]])
    def test_extra_required_and_short_description(self):
        c=FakeConnection(overrides={("E_DILDAY","NEW_COL"):("E_DILDAY","NEW_COL","VARCHAR2",5,5,"B","N",None),
                                    ("E_DILDAY","E_DESCR"):("E_DILDAY","E_DESCR","VARCHAR2",50,50,"B","Y",None)})
        r=scan(c,"ERP")
        self.assertIn("OTHER_REQUIRED_COLUMNS_REVIEW",[f["code"] for f in r["findings"]])
        self.assertIn("COLUMN_TOO_SHORT",[f["code"] for f in r["findings"]])
    def test_sql_failure_rolls_back(self):
        class Failing(FakeCursor):
            def execute(self,sql,binds=None):
                if "ALL_TAB_COLUMNS" in sql: raise RuntimeError("sensitive details")
                super().execute(sql,binds)
        c=FakeConnection();c.cursor=lambda:Failing(c)
        with self.assertRaises(RuntimeError): scan(c,"ERP")
        self.assertTrue(c.rolled_back)
    def test_error_redaction_and_bad_owner(self):
        self.assertEqual(safe_error(RuntimeError("secret user and password")),"PREFLIGHT_ERROR")
        c=FakeConnection()
        with self.assertRaises(ValueError):scan(c,"ERP;DELETE")
        self.assertFalse(c.calls)


if __name__=="__main__":unittest.main()
