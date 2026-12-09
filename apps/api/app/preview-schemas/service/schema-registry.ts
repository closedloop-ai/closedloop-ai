import { Prisma, withDb } from "@repo/database";

export async function readRegistryRow(schemaName: string): Promise<{
  registryRow: { lastSeenAt: Date; branch: string | null } | null;
  registryTableMissing: boolean;
}> {
  try {
    const rows = await withDb((db) =>
      db.$queryRaw<{ last_seen_at: string; branch: string | null }[]>(
        Prisma.sql`
          SELECT last_seen_at, branch
          FROM public.preview_schemas
          WHERE schema_name = ${schemaName}
          ORDER BY last_seen_at DESC
          LIMIT 1
        `
      )
    );

    if (rows.length === 0) {
      return { registryRow: null, registryTableMissing: false };
    }

    return {
      registryRow: {
        lastSeenAt: new Date(rows[0].last_seen_at),
        branch: rows[0].branch ?? null,
      },
      registryTableMissing: false,
    };
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") {
      return { registryRow: null, registryTableMissing: true };
    }
    throw err;
  }
}

export async function listPreviewSchemas(): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ nspname: string }[]>(Prisma.sql`
      SELECT nspname
      FROM pg_namespace
      WHERE nspname LIKE 'preview_%'
      ORDER BY nspname
    `)
  );
  return rows.map((r) => r.nspname);
}
