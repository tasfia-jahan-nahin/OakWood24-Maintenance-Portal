BEGIN;
ALTER TABLE public.daily_queue ADD COLUMN creator_id uuid;

CREATE FUNCTION public.set_daily_queue_creator_id() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.creator_id := auth.uid();
  ELSE
    NEW.creator_id := OLD.creator_id;
    NEW.kind := OLD.kind;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER daily_queue_creator_id BEFORE INSERT OR UPDATE ON public.daily_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_daily_queue_creator_id();

ALTER POLICY daily_queue_delete ON public.daily_queue
  USING (kind = 'note' OR creator_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
COMMIT;
