-- Required even on development databases created with prisma db push.
BEGIN;
CREATE FUNCTION public.enqueue_taxflow() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'confirmed' THEN
      INSERT INTO public."TaxSyncOutbox" ("sourceId", "connectionId", "availableAt")
        SELECT NEW.id, link.id, CURRENT_TIMESTAMP AT TIME ZONE 'UTC'  FROM public."TaxFlowConnection" link
        WHERE link."userId" = NEW."userId" AND link."connectedAt" IS NOT NULL
          AND link."syncEnabled";
    END IF;
  ELSE
    -- Only enrolled sources are tracked. No backfill of historical transactions.
    UPDATE public."TaxSyncOutbox" SET revision = revision + 1, pending = true,
      attempts = 0, "availableAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      WHERE "sourceId" = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER taxflow_change AFTER INSERT OR UPDATE OF amount, "transactionDate", type, status
ON public."Transaction" FOR EACH ROW EXECUTE FUNCTION public.enqueue_taxflow();
COMMIT;
