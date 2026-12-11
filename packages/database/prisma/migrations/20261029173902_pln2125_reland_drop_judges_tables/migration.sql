-- PLN-2125: drop the Judges tables and enums, and remove PromptType's JUDGE
-- value. Re-lands 20261028213000_pln2125_drop_judges_tables (#9287) with the
-- same end state, under the migration-immutability delete -> re-land hatch, so
-- it can carry the marker below: deploy-production's
-- check-deployed-destructive-migrations refused the original because every
-- servable deployment declares prompt_registry.prompt_type, which never clears
-- since the column stays in the schema.
--
-- IDEMPOTENT, because stage already applied 20261028213000 and production did
-- not. On a database where it ran, the enum swap is skipped (PromptType holds
-- only AGENT) and every DROP is IF EXISTS. On one where it did not, this runs
-- the original's statements.
--
-- destructive-migration-ok(prompt_registry.prompt_type): the column is kept and its type keeps the name "PromptType" with the AGENT value; only the JUDGE label is removed. Every prompt_registry reader and writer was removed by #9031 (fb4d441e09, an ancestor of production 61c29975be), and 20261027120000_pln2125_empty_judges_data emptied prompt_registry, so no row holds JUDGE.

-- AlterEnum
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema()
      AND t.typname = 'PromptType'
      AND e.enumlabel <> 'AGENT'
  ) THEN
    CREATE TYPE "PromptType_new" AS ENUM ('AGENT');
    ALTER TABLE "prompt_registry" ALTER COLUMN "prompt_type" TYPE "PromptType_new" USING ("prompt_type"::text::"PromptType_new");
    ALTER TYPE "PromptType" RENAME TO "PromptType_old";
    ALTER TYPE "PromptType_new" RENAME TO "PromptType";
    DROP TYPE "PromptType_old";
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE IF EXISTS "artifact_evaluations" DROP CONSTRAINT IF EXISTS "artifact_evaluations_artifact_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "artifact_evaluations" DROP CONSTRAINT IF EXISTS "artifact_evaluations_loop_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_scores" DROP CONSTRAINT IF EXISTS "judge_scores_evaluation_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_scores" DROP CONSTRAINT IF EXISTS "judge_scores_prompt_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_human_scores" DROP CONSTRAINT IF EXISTS "judge_human_scores_evaluation_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_human_scores" DROP CONSTRAINT IF EXISTS "judge_human_scores_judge_score_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_human_scores" DROP CONSTRAINT IF EXISTS "judge_human_scores_organization_id_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "judge_human_scores" DROP CONSTRAINT IF EXISTS "judge_human_scores_user_id_fkey";

-- DropTable
DROP TABLE IF EXISTS "artifact_evaluations";

-- DropTable
DROP TABLE IF EXISTS "judge_scores";

-- DropTable
DROP TABLE IF EXISTS "judge_human_scores";

-- DropEnum
DROP TYPE IF EXISTS "EvaluationReportType";

-- DropEnum
DROP TYPE IF EXISTS "EvalStatus";
