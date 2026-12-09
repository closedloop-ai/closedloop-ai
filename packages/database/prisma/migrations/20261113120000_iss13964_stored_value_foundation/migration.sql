-- ISS-13964 (PLN-2267 T-2.1): the stored-value foundation. Statement triggers
-- append marks naming the rows a writer changed; the stored-value drain
-- (apps/api/app/stored-values/) resolves them to targets after commit,
-- queues the targets, and is the only writer of stored columns. Nothing here
-- installs a trigger: each value's migration does, rendered from the registry
-- (apps/api/__tests__/support/stored-values/render-trigger-ddl.ts).
--
-- Tables, index and columns are Prisma-generated; the sequence and the
-- function are hand-written (Prisma cannot express either).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "stored_value_marks" (
    "id" BIGSERIAL NOT NULL,
    "value_key" TEXT NOT NULL,
    "subject_kind" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "organization_id" UUID,
    "marked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_value_marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stored_value_queue" (
    "value_key" TEXT NOT NULL,
    "target_key" TEXT NOT NULL,
    "organization_id" UUID NOT NULL,
    "priority" SMALLINT NOT NULL,
    "dirty_seq" BIGINT NOT NULL,
    "first_dirtied_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error_code" TEXT,
    "parked_at" TIMESTAMPTZ(6),

    CONSTRAINT "stored_value_queue_pkey" PRIMARY KEY ("value_key","target_key")
);

-- CreateIndex
-- index-lock-ok(stored_value_marks): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL this migration wraps in one transaction
CREATE INDEX IF NOT EXISTS "stored_value_marks_organization_id_id_idx" ON "stored_value_marks"("organization_id", "id");

-- CreateIndex
-- index-lock-ok(stored_value_queue): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL this migration wraps in one transaction
CREATE INDEX IF NOT EXISTS "stored_value_queue_claimable_idx" ON "stored_value_queue"("value_key", "priority", "first_dirtied_at", "target_key") WHERE (parked_at IS NULL);

-- HAND-WRITTEN below.
--
-- The fence for a queue row's clear: each resolution stamps its rows with one
-- value, so a re-dirty after a claim carries a larger one and survives it.
CREATE SEQUENCE "stored_value_dirty_seq";

-- destructive-migration-ok(dynamic-sql): the INSERT/DELETE branch of stored_value_mark() below; the format() text is a fixed INSERT INTO stored_value_marks whose only substitutions are trigger arguments rendered from the registry, so it can drop or alter nothing
-- destructive-migration-ok(dynamic-sql): the UPDATE branch of stored_value_mark() below; the format() text is a fixed INSERT INTO stored_value_marks whose only substitutions are trigger arguments rendered from the registry, so it can drop or alter nothing

-- stored_value_mark(): THE CONTRACT. Append-only: it inserts into
-- `stored_value_marks` and nothing else. No unique key and no foreign key on
-- that table, so a mark can neither block on nor fail with a concurrent
-- write. No reads: it reads only the statement's transition tables, never
-- another table. No locks: it takes no advisory or row lock, so the lock
-- table cost of a write is constant in the rows it writes (ISS-14049).
--
-- Installed as statement-level AFTER INSERT/UPDATE/DELETE triggers with
-- transition tables, and an AFTER TRUNCATE trigger, on each input table.
-- Arguments, all text:
--   0: the comma-separated primary-key columns pairing an UPDATE's old and
--      new rows;
--   1: SQL over a transition row giving its organization id, or NULL;
--   2..: one spec per value reading the table:
--      `value_key|read columns|kind=expr;kind=expr`, where `expr` is SQL over
--      a transition row giving the subject key.
--
-- A value is marked only when one of its own read columns changed
-- (`ROW(old) IS DISTINCT FROM ROW(new)`; transition tables cannot be
-- column-filtered). An UPDATE marks the old and the new key, so a row whose
-- key moved marks both. TRUNCATE has no transition tables: it marks kind `all`
-- once per value, organization NULL.
CREATE FUNCTION "stored_value_mark"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pair_columns text[] := string_to_array(TG_ARGV[0], ',');
  org_expr text := TG_ARGV[1];
  spec text;
  value_key text;
  read_columns text[];
  subject text;
  kind text;
  key_expr text;
  pair_predicate text;
  unpaired_predicate text;
  changed_predicate text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT
      string_agg(format('n.%1$I = o.%1$I', pair_column), ' AND '),
      string_agg(format('o.%1$I IS NULL OR n.%1$I IS NULL', pair_column), ' OR ')
    INTO pair_predicate, unpaired_predicate
    FROM unnest(pair_columns) AS pair_column;
  END IF;

  FOR i IN 2 .. TG_NARGS - 1 LOOP
    spec := TG_ARGV[i];
    value_key := split_part(spec, '|', 1);

    IF TG_OP = 'TRUNCATE' THEN
      INSERT INTO "stored_value_marks" ("value_key", "subject_kind", "subject_key", "organization_id")
      VALUES (value_key, 'all', '*', NULL);
      CONTINUE;
    END IF;

    read_columns := string_to_array(split_part(spec, '|', 2), ',');
    IF TG_OP = 'UPDATE' THEN
      SELECT format('ROW(%s) IS DISTINCT FROM ROW(%s)',
        string_agg(format('o.%I', read_column), ', '),
        string_agg(format('n.%I', read_column), ', '))
      INTO changed_predicate
      FROM unnest(read_columns) AS read_column;
    END IF;

    -- Everything after the second `|`: an expression may itself hold `|`.
    FOREACH subject IN ARRAY string_to_array(
      substr(spec, length(value_key) + length(split_part(spec, '|', 2)) + 3), ';'
    ) LOOP
      kind := split_part(subject, '=', 1);
      key_expr := substr(subject, length(kind) + 2);

      IF TG_OP = 'INSERT' OR TG_OP = 'DELETE' THEN
        EXECUTE format(
          'INSERT INTO "stored_value_marks" ("value_key", "subject_kind", "subject_key", "organization_id")
           SELECT DISTINCT %1$L, %2$L, (%3$s)::text, (%4$s)::uuid
           FROM %5$I WHERE (%3$s) IS NOT NULL',
          value_key, kind, key_expr, org_expr,
          CASE WHEN TG_OP = 'INSERT' THEN 'new_rows' ELSE 'old_rows' END
        );
      ELSE
        EXECUTE format(
          'INSERT INTO "stored_value_marks" ("value_key", "subject_kind", "subject_key", "organization_id")
           SELECT DISTINCT %1$L, %2$L, side.key, side.org
           FROM old_rows o
           FULL JOIN new_rows n ON %5$s
           CROSS JOIN LATERAL (
             SELECT (%3$s)::text, (%4$s)::uuid FROM (SELECT o.*) r
             UNION ALL
             SELECT (%3$s)::text, (%4$s)::uuid FROM (SELECT n.*) r
           ) side(key, org)
           WHERE side.key IS NOT NULL AND (%6$s OR %7$s)',
          value_key, kind, key_expr, org_expr,
          pair_predicate, unpaired_predicate, changed_predicate
        );
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;

COMMIT;
