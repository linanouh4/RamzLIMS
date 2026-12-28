BEGIN;

ALTER TABLE public.quotations
  ADD COLUMN vat_mode text
    CHECK (vat_mode IN ('inclusive', 'exclusive')),
  ADD COLUMN customer_responsibilities text
    CHECK (char_length(customer_responsibilities) <= 10000),
  ADD COLUMN quotation_conditions text
    CHECK (char_length(quotation_conditions) <= 10000);

DO $$
DECLARE
  v_attnum smallint;
BEGIN

  SELECT attnum INTO v_attnum
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.quotation_items'::regclass
    AND attname = 'line_total'
    AND attgenerated = 's'
    AND NOT attisdropped;

  IF v_attnum IS NULL THEN
    RAISE EXCEPTION 'Expected generated line total not found';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.quotation_items'::regclass
      AND v_attnum = ANY(conkey)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index
    WHERE indrelid = 'public.quotation_items'::regclass
      AND v_attnum = ANY(indkey)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.quotation_items'::regclass
      AND attnum = v_attnum
      AND attacl IS NOT NULL
  ) OR pg_catalog.col_description(
    'public.quotation_items'::regclass,
    v_attnum::integer
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Review line total dependencies';
  END IF;

END;
$$;

ALTER TABLE public.quotation_items
  DROP COLUMN line_total RESTRICT;

ALTER TABLE public.quotation_items
  ALTER COLUMN unit_price TYPE numeric(15,3);

ALTER TABLE public.quotation_items
  ADD COLUMN line_total numeric
  GENERATED ALWAYS AS (
    round(quantity * unit_price, 2)
  ) STORED;


DO $$
DECLARE
  v_definition text;
  v_before text;
  v_after text;
  v_function regprocedure;
BEGIN

  FOREACH v_function IN ARRAY ARRAY[
    'public.create_quotation_draft(jsonb,jsonb)'::regprocedure,
    'public.update_quotation_draft(bigint,integer,jsonb,jsonb)'::regprocedure,
    'public.branch_manager_edit_quotation(bigint,integer,jsonb,jsonb)'::regprocedure
  ]
  LOOP

    v_definition := pg_get_functiondef(v_function);

    v_before := 'item.unit_price < 0';
    v_after := 'item.unit_price < 0 OR item.unit_price <> round(item.unit_price, 3)';

    IF (length(v_definition) -
        length(replace(v_definition, v_before, '')))
        <> length(v_before) THEN
      RAISE EXCEPTION 'Unexpected price validation: %', v_function;
    END IF;

    v_definition := replace(v_definition, v_before, v_after);

    IF v_function =
      'public.create_quotation_draft(jsonb,jsonb)'::regprocedure
    THEN

      v_before := 'city, region, status, created_by, branch_id';
      v_after := v_before ||
        ', vat_mode, customer_responsibilities, quotation_conditions';

      IF (length(v_definition) -
          length(replace(v_definition, v_before, '')))
          <> length(v_before) THEN
        RAISE EXCEPTION 'Unexpected quotation insert';
      END IF;

      v_definition := replace(v_definition, v_before, v_after);

      v_before := 'h.city, h.region, ''Draft'', v_employee_id, h.branch_id';

      v_after := v_before ||
        ', p_header->>''vat_mode'',
           p_header->>''customer_responsibilities'',
           p_header->>''quotation_conditions''';

    ELSIF v_function =
      'public.update_quotation_draft(bigint,integer,jsonb,jsonb)'::regprocedure
    THEN

      v_before := 'draft_version = draft_version + 1';

      v_after :=
        'vat_mode = CASE WHEN p_header ? ''vat_mode''
          THEN p_header->>''vat_mode'' ELSE vat_mode END,
         customer_responsibilities =
          CASE WHEN p_header ? ''customer_responsibilities''
          THEN p_header->>''customer_responsibilities''
          ELSE customer_responsibilities END,
         quotation_conditions =
          CASE WHEN p_header ? ''quotation_conditions''
          THEN p_header->>''quotation_conditions''
          ELSE quotation_conditions END,
         ' || v_before;

    ELSE

      v_before := 'draft_version = q.draft_version + 1';

      v_after :=
        'vat_mode = CASE WHEN p_header ? ''vat_mode''
          THEN p_header->>''vat_mode'' ELSE q.vat_mode END,
         customer_responsibilities =
          CASE WHEN p_header ? ''customer_responsibilities''
          THEN p_header->>''customer_responsibilities''
          ELSE q.customer_responsibilities END,
         quotation_conditions =
          CASE WHEN p_header ? ''quotation_conditions''
          THEN p_header->>''quotation_conditions''
          ELSE q.quotation_conditions END,
         ' || v_before;

    END IF;

    IF (length(v_definition) -
        length(replace(v_definition, v_before, '')))
        <> length(v_before) THEN
      RAISE EXCEPTION 'Unexpected quotation save function: %', v_function;
    END IF;

    v_definition := replace(v_definition, v_before, v_after);

    EXECUTE v_definition;

  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;