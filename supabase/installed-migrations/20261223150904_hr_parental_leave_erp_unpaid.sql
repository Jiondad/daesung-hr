-- Match the confirmed ERP E_DILIG code 19 setting. Other rows and privileges unchanged.
CREATE OR REPLACE FUNCTION hr_work.attendance_codebook()
 RETURNS TABLE(attendance_kind text, cd_dilig text, fg_money text, leave_days numeric)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 VALUES
 ('연차휴가'::text,'02'::text,'1'::text,1::numeric),
 ('보건휴가'::text,'03'::text,'0'::text,0::numeric),
 ('산재병가'::text,'06'::text,'0'::text,0::numeric),
 ('유급휴가'::text,'07'::text,'1'::text,0::numeric),
 ('무급휴가'::text,'08'::text,'0'::text,0::numeric),
 ('사외근무'::text,'09'::text,'1'::text,0::numeric),
 ('교육/훈련'::text,'13'::text,'1'::text,0::numeric),
 ('휴직'::text,'14'::text,'0'::text,0::numeric),
 ('병가'::text,'15'::text,'0'::text,0::numeric),
 ('오전 반차'::text,'17'::text,'1'::text,0.5::numeric),
 ('오후 반차'::text,'17'::text,'1'::text,0.5::numeric),
 ('육아휴직'::text,'19'::text,'0'::text,0::numeric),
 ('출산유급'::text,'20'::text,'1'::text,0::numeric),
 ('반반차'::text,'22'::text,'1'::text,0.25::numeric)
 $function$;
