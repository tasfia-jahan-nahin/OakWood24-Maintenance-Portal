BEGIN;
CREATE TABLE public.personal_activity_reports (
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('day', 'week', 'month')),
  period_start date NOT NULL,
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 262144),
  PRIMARY KEY (owner_id, kind, period_start)
);
ALTER TABLE public.personal_activity_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_activity_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_activity_reports TO authenticated;
CREATE POLICY personal_activity_reports_owner ON public.personal_activity_reports FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid())) WITH CHECK (owner_id = (SELECT auth.uid()));
COMMIT;
