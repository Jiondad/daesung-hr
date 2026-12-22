CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
REVOKE ALL ON TABLE net.http_request_queue,net._http_response FROM PUBLIC,anon,authenticated;
-- Each file is hidden immediately at its 30-day expiry; the actual object is deleted by the next hourly run.
SELECT cron.schedule('hr-notice-attachment-retention','0 * * * *',
 $job$ SELECT net.http_post(
   url:='https://eglcxrzbycpqxyhszimt.supabase.co/functions/v1/hr-notice-cleanup',
   headers:=jsonb_build_object('Content-Type','application/json','x-hr-cleanup-key',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='hr_notice_cleanup_token')),
   body:='{}'::jsonb,timeout_milliseconds:=30000
 ); $job$);
