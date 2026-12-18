-- TF4 review 4: which model names had no price, and answers that did not name their model.
ALTER TABLE "TaxOcrJob" ADD COLUMN "unpricedModels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "TaxOcrJob" ADD COLUMN "modelAssumed" BOOLEAN NOT NULL DEFAULT false;
