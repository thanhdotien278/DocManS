-- Story 22.1 (I-01): chuẩn hóa cấu hình council_formation.IRB cũ có memberCount < 5 (ngưỡng min=3 trước D-IRB-1) lên tối thiểu 5.
DO $$
DECLARE
  raw_val TEXT;
  parsed JSONB;
BEGIN
  SELECT "value" INTO raw_val FROM "system_parameters" WHERE "key" = 'council_formation.IRB';
  IF raw_val IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    parsed := raw_val::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;
  IF jsonb_typeof(parsed) = 'object'
    AND jsonb_typeof(parsed -> 'memberCount') = 'number'
    AND ((parsed ->> 'memberCount')::numeric >= 3)
    AND ((parsed ->> 'memberCount')::numeric < 5)
  THEN
    UPDATE "system_parameters"
    SET "value" = jsonb_set(parsed, '{memberCount}', '5'::jsonb)::text,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "key" = 'council_formation.IRB';
  END IF;
END $$;
