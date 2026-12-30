-- Separate snapshots. No employee, annual leave, payroll or ERP writes.
BEGIN;
CREATE TABLE hr_retirement.settlement_records (
 employee_id uuid PRIMARY KEY,
 employee_no text NOT NULL,
 employee_name text NOT NULL,
 hire_date date NOT NULL,
 last_date date NOT NULL,
 statutory numeric NOT NULL CHECK (statutory BETWEEN 0 AND 10000 AND scale(statutory)<=4),
 fiscal numeric NOT NULL CHECK (fiscal BETWEEN 0 AND 10000 AND scale(fiscal)<=4),
 remaining numeric NOT NULL CHECK (remaining BETWEEN 0 AND 10000 AND scale(remaining)<=4),
 prior numeric NOT NULL CHECK (prior BETWEEN 0 AND 10000 AND scale(prior)<=4),
 statutory_actual boolean NOT NULL,
 fiscal_actual boolean NOT NULL,
 checked boolean NOT NULL,
 wage bigint CHECK(wage BETWEEN 1 AND 100000000),
 difference numeric GENERATED ALWAYS AS (statutory-fiscal) STORED,
 supplement numeric GENERATED ALWAYS AS (greatest(0,statutory-fiscal-prior)) STORED,
 settlement numeric GENERATED ALWAYS AS (remaining+greatest(0,statutory-fiscal-prior)) STORED,
 allowance bigint GENERATED ALWAYS AS (ceil((remaining+greatest(0,statutory-fiscal-prior))*wage)::bigint) STORED,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by text NOT NULL,
 confirmed_at timestamptz,
 confirmed_by text,
 CHECK(last_date BETWEEN hire_date AND DATE '2100-12-31'),
 CHECK ((status='draft' AND confirmed_at IS NULL AND confirmed_by IS NULL) OR
 (status='confirmed' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND checked AND statutory_actual AND fiscal_actual AND wage IS NOT NULL))
);
ALTER TABLE hr_retirement.settlement_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE hr_retirement.settlement_records FROM PUBLIC,anon,authenticated,service_role;

-- Confirmed records are immutable, not even replaced by a second save.
CREATE FUNCTION hr_retirement.prevent_settlement_mutation() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 IF OLD.status='confirmed' THEN RAISE EXCEPTION 'confirmed settlement is immutable' USING ERRCODE='55000'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_retirement.prevent_settlement_mutation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_confirmed_settlement BEFORE UPDATE OR DELETE ON hr_retirement.settlement_records
 FOR EACH ROW EXECUTE FUNCTION hr_retirement.prevent_settlement_mutation();

CREATE FUNCTION hr_retirement.settlement_actor() RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE actor text;
BEGIN
 SELECT e.employee_no||' · '||e.name INTO actor
 FROM public.employees e JOIN public.user_roles r ON r.user_id=e.auth_user_id
 WHERE r.user_id=auth.uid() AND r.enabled AND r.role IN ('admin','super_admin')
 AND e.archived_at IS NULL AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date);
 IF actor IS NULL THEN RAISE EXCEPTION 'Settlement administrator required' USING ERRCODE='42501'; END IF;
 RETURN actor;
END $$;
REVOKE ALL ON FUNCTION hr_retirement.settlement_actor() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION hr_retirement.read_settlement_records() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 PERFORM hr_retirement.settlement_actor();
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.updated_at DESC) FROM hr_retirement.settlement_records s),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION hr_retirement.read_settlement_records() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_retirement.read_settlement_records() TO authenticated;

CREATE FUNCTION hr_retirement.write_settlement_record(p_employee_no text,p_expected_revision integer,p_action text,p_input jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
 actor text:=hr_retirement.settlement_actor();
 today date:=(now() AT TIME ZONE 'Asia/Seoul')::date;
 target public.employees%ROWTYPE;
 existing hr_retirement.settlement_records%ROWTYPE;
 new_row hr_retirement.settlement_records%ROWTYPE;
 d date; a numeric; b numeric; c numeric; p numeric; w numeric;
 aa boolean; bb boolean; verified boolean;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('draft','confirm') OR p_expected_revision IS NULL OR p_expected_revision<0 THEN
  RAISE EXCEPTION 'Invalid settlement action' USING ERRCODE='22023';
 END IF;
 SELECT * INTO target FROM public.employees WHERE employee_no=p_employee_no FOR UPDATE;
 IF NOT FOUND OR NOT ((target.leave_management_applies AND target.archived_at IS NULL) OR target.termination_date IS NOT NULL) THEN
  RETURN jsonb_build_object('result','not_eligible');
 END IF;
 SELECT * INTO existing FROM hr_retirement.settlement_records WHERE employee_id=target.id FOR UPDATE;
 IF existing.status='confirmed' THEN RETURN jsonb_build_object('result','already_confirmed'); END IF;
 IF coalesce(existing.revision,0)<>p_expected_revision THEN RETURN jsonb_build_object('result','state_changed'); END IF;
 IF p_action='confirm' THEN
  IF existing.revision IS NULL THEN RETURN jsonb_build_object('result','draft_required'); END IF;
  IF existing.last_date>today OR target.termination_date IS DISTINCT FROM existing.last_date OR target.hire_date IS DISTINCT FROM existing.hire_date THEN
   RETURN jsonb_build_object('result','retirement_date_required');
  END IF;
  IF NOT (existing.statutory_actual AND existing.fiscal_actual AND existing.checked AND existing.wage IS NOT NULL) THEN
   RETURN jsonb_build_object('result','verification_required');
  END IF;
  UPDATE hr_retirement.settlement_records SET status='confirmed',revision=revision+1,updated_at=now(),updated_by=actor,
    confirmed_at=now(),confirmed_by=actor WHERE employee_id=target.id RETURNING * INTO new_row;
 ELSE
  IF p_input IS NULL OR jsonb_typeof(p_input)<>'object' THEN RAISE EXCEPTION 'Invalid settlement input' USING ERRCODE='22023'; END IF;
  d:=(p_input->>'last_date')::date;
  a:=(p_input->>'statutory')::numeric; b:=(p_input->>'fiscal')::numeric;
  c:=(p_input->>'remaining')::numeric; p:=(p_input->>'prior')::numeric;
  w:=(p_input->>'wage')::numeric;
  aa:=coalesce((p_input->>'statutory_actual')::boolean,false);
  bb:=coalesce((p_input->>'fiscal_actual')::boolean,false);
  verified:=coalesce((p_input->>'checked')::boolean,false);
  IF d IS NULL OR NOT isfinite(d) OR target.hire_date IS NULL OR d<target.hire_date OR d>DATE '2100-12-31'
   OR (target.termination_date IS NOT NULL AND d<>target.termination_date)
   OR a IS NULL OR b IS NULL OR c IS NULL OR p IS NULL
   OR a NOT BETWEEN 0 AND 10000 OR b NOT BETWEEN 0 AND 10000 OR c NOT BETWEEN 0 AND 10000 OR p NOT BETWEEN 0 AND 10000
   OR scale(a)>4 OR scale(b)>4 OR scale(c)>4 OR scale(p)>4
   OR (w IS NOT NULL AND (w NOT BETWEEN 1 AND 100000000 OR trunc(w)<>w)) THEN
   RAISE EXCEPTION 'Invalid settlement input' USING ERRCODE='22023';
  END IF;
  INSERT INTO hr_retirement.settlement_records(employee_id,employee_no,employee_name,hire_date,last_date,statutory,fiscal,remaining,prior,
   statutory_actual,fiscal_actual,checked,wage,updated_by)
  VALUES(target.id,target.employee_no,target.name,target.hire_date,d,a,b,c,p,aa,bb,verified,w::bigint,actor)
  ON CONFLICT(employee_id) DO UPDATE SET employee_no=excluded.employee_no,employee_name=excluded.employee_name,hire_date=excluded.hire_date,
   last_date=excluded.last_date,statutory=excluded.statutory,fiscal=excluded.fiscal,remaining=excluded.remaining,prior=excluded.prior,
   statutory_actual=excluded.statutory_actual,fiscal_actual=excluded.fiscal_actual,checked=excluded.checked,wage=excluded.wage,
   updated_at=now(),updated_by=actor,revision=hr_retirement.settlement_records.revision+1 RETURNING * INTO new_row;
 END IF;
 RETURN jsonb_build_object('result','ok','record',to_jsonb(new_row));
END $$;
REVOKE ALL ON FUNCTION hr_retirement.write_settlement_record(text,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_retirement.write_settlement_record(text,integer,text,jsonb) TO authenticated;

CREATE FUNCTION public.hr_retirement_records() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
 AS $$ SELECT hr_retirement.read_settlement_records() $$;
CREATE FUNCTION public.hr_retirement_record_save(p_employee_no text,p_expected_revision integer,p_action text,p_input jsonb DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql SET search_path TO ''
 AS $$ SELECT hr_retirement.write_settlement_record(p_employee_no,p_expected_revision,p_action,p_input) $$;
REVOKE ALL ON FUNCTION public.hr_retirement_records(),public.hr_retirement_record_save(text,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_retirement_records(),public.hr_retirement_record_save(text,integer,text,jsonb) TO authenticated;
COMMIT;
