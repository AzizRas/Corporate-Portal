ALTER TABLE hire_pipeline
  ADD COLUMN guided_bucket text CHECK (guided_bucket IN ('match','reserve'));

CREATE INDEX hire_pipeline_guided_bucket_idx
  ON hire_pipeline (guided_bucket, vacancy_id)
  WHERE guided_bucket IS NOT NULL;
