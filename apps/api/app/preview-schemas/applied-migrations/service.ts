import { Prisma, withDb } from "@repo/database";

export type AppliedMigrationRow = {
  name: string;
  finishedAt: string | null;
  rolledBackAt: string | null;
};

type MigrationRecord = {
  migration_name: string;
  finished_at: Date | string | null;
  rolled_back_at: Date | string | null;
};

export const appliedMigrationsService = {
  async list(): Promise<AppliedMigrationRow[]> {
    const rows = await withDb((db) =>
      db.$queryRaw<MigrationRecord[]>(Prisma.sql`
        SELECT migration_name, finished_at, rolled_back_at
        FROM "public"."_prisma_migrations"
        ORDER BY migration_name
      `)
    );
    return rows.map((row) => ({
      name: row.migration_name,
      finishedAt: toIso(row.finished_at),
      rolledBackAt: toIso(row.rolled_back_at),
    }));
  },

  servingSha(): string | undefined {
    return process.env.VERCEL_GIT_COMMIT_SHA || undefined;
  },
};

function toIso(value: Date | string | null): string | null {
  if (value === null) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : value;
}
