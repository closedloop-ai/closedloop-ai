import { Prisma, withDb } from "@repo/database";
import type { CategoryCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";

export async function readObservation(
  schemaName: string
): Promise<{ firstObservedAt: Date } | null> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ first_observed_at: string }[]>(Prisma.sql`
      SELECT first_observed_at
      FROM public.preview_schemas_observations
      WHERE schema_name = ${schemaName}
      LIMIT 1
    `)
  );

  if (rows.length === 0) {
    return null;
  }

  return { firstObservedAt: new Date(rows[0].first_observed_at) };
}

export async function readObservations(
  schemaNames: string[]
): Promise<Map<string, Date>> {
  if (schemaNames.length === 0) {
    return new Map();
  }

  const rows = await withDb((db) =>
    db.$queryRaw<{ schema_name: string; first_observed_at: string }[]>(
      Prisma.sql`
        SELECT schema_name, first_observed_at
        FROM public.preview_schemas_observations
        WHERE schema_name = ANY(${schemaNames})
      `
    )
  );

  return new Map(
    rows.map((r) => [r.schema_name, new Date(r.first_observed_at)])
  );
}

export async function upsertObservations(schemaNames: string[]): Promise<void> {
  if (schemaNames.length === 0) {
    return;
  }

  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO public.preview_schemas_observations (schema_name)
      SELECT unnest(${schemaNames}::text[])
      ON CONFLICT (schema_name) DO NOTHING
    `)
  );
}

async function cleanupStaleObservations(): Promise<void> {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DO $$
      BEGIN
        IF to_regclass('public.preview_schemas') IS NOT NULL THEN
          DELETE FROM public.preview_schemas_observations AS observation
          WHERE EXISTS (
            SELECT 1
            FROM public.preview_schemas AS registry
            WHERE registry.schema_name = observation.schema_name
          );
        END IF;

        DELETE FROM public.preview_schemas_observations AS observation
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_namespace AS pg_ns
          WHERE pg_ns.nspname = observation.schema_name
            AND pg_ns.nspname LIKE 'preview_%'
        );
      END $$;
    `)
  );
}

export async function cleanupStaleObservationsSafely(
  counters: CategoryCounters
): Promise<void> {
  try {
    await cleanupStaleObservations();
  } catch (err) {
    log.error("[preview-schema-cleanup] cleanupStaleObservations failed", {
      error: parseError(err),
    });
    counters.registryReadErrored += 1;
  }
}
