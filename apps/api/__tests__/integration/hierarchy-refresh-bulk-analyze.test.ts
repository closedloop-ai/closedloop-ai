import { LinkType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import type { Client } from "pg";
import { v7 as uuidv7 } from "uuid";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";
import { withFixtureClient } from "../utils/fixture-db";

const THRESHOLD = 1000;
const CASE_TIMEOUT_MS = 20_000;
const SPLIT_ROLES =
  Boolean(process.env.MIGRATE_DATABASE_URL) &&
  process.env.MIGRATE_DATABASE_URL !== process.env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14320 ANALYZE before a bulk hierarchy refresh",
  () => {
    beforeAll(async () => {
      await withFixtureClient("ISS-14320 autovacuum off", async (client) => {
        await client.query(
          "ALTER TABLE artifacts SET (autovacuum_enabled = false)"
        );
        await client.query(
          "ALTER TABLE artifact_links SET (autovacuum_enabled = false)"
        );
      });
    });

    afterAll(async () => {
      await withFixtureClient(
        "ISS-14320 autovacuum restore",
        async (client) => {
          await client.query(
            "ALTER TABLE artifacts RESET (autovacuum_enabled)"
          );
          await client.query(
            "ALTER TABLE artifact_links RESET (autovacuum_enabled)"
          );
        }
      );
    });

    afterEach(async () => {
      await organizations.cleanup();
    });

    for (const [rows, analyzes] of [
      [THRESHOLD - 1, false],
      [THRESHOLD, true],
    ] as const) {
      it(`${analyzes ? "analyzes" : "does not analyze"} when one statement moves ${rows} artifacts between projects`, async () => {
        const world = await seedWorld();
        const ids = await seedArtifacts(world, world.sourceProjectId, rows);
        await settleStatistics();
        const before = await analyzeCounts();

        await withDb((db) =>
          db.$executeRaw(Prisma.sql`
            UPDATE "artifacts" SET "project_id" = ${world.targetProjectId}::uuid
            WHERE "id" = ANY(${ids}::uuid[])
          `)
        );

        const after = await analyzeCounts();
        expect({
          artifacts: after.artifacts > before.artifacts,
          artifactLinks: after.artifactLinks > before.artifactLinks,
        }).toEqual({ artifacts: analyzes, artifactLinks: analyzes });
      });

      it(`${analyzes ? "analyzes" : "does not analyze"} when one statement inserts ${rows} PRODUCES links`, async () => {
        const world = await seedWorld();
        const sources = await seedArtifacts(world, world.sourceProjectId, rows);
        const targets = await seedArtifacts(world, world.sourceProjectId, rows);
        await settleStatistics();
        const before = await analyzeCounts();

        await withDb((db) =>
          db.$executeRaw(Prisma.sql`
            INSERT INTO "artifact_links"
              ("id", "organization_id", "source_id", "target_id", "link_type")
            SELECT link.id, ${world.organizationId}::uuid, link.source_id,
              link.target_id, ${LinkType.Produces}::"LinkType"
            FROM unnest(
              ${sources.map(() => uuidv7())}::uuid[],
              ${sources}::uuid[],
              ${targets}::uuid[]
            ) AS link(id, source_id, target_id)
          `)
        );

        const after = await analyzeCounts();
        expect({
          artifacts: after.artifacts > before.artifacts,
          artifactLinks: after.artifactLinks > before.artifactLinks,
        }).toEqual({ artifacts: analyzes, artifactLinks: analyzes });
      });
    }

    describe.skipIf(SPLIT_ROLES)(
      "with the single owning superuser role (skipped under a MIGRATE_DATABASE_URL split)",
      () => {
        it("analyzes for a writer that owns neither table, through the owner's function", async () => {
          const world = await seedWorld();
          const ids = await seedArtifacts(
            world,
            world.sourceProjectId,
            THRESHOLD
          );

          await withProbeRole(async (role) => {
            expect(await ownsEitherTable(role)).toBe(false);
            await settleStatistics();
            const before = await analyzeCounts();

            await withDb.tx(async (tx) => {
              await tx.$executeRaw(
                Prisma.sql`SELECT set_config('role', ${role}, true)`
              );
              await tx.$executeRaw(Prisma.sql`
            UPDATE "artifacts" SET "project_id" = ${world.targetProjectId}::uuid
            WHERE "id" = ANY(${ids}::uuid[])
          `);
            });

            const after = await analyzeCounts();
            expect({
              artifacts: after.artifacts > before.artifacts,
              artifactLinks: after.artifactLinks > before.artifactLinks,
            }).toEqual({ artifacts: true, artifactLinks: true });
          });
        });
      }
    );

    it("skips the ANALYZE and still moves the rows when another session holds the table's lock", {
      timeout: CASE_TIMEOUT_MS,
    }, async () => {
      const world = await seedWorld();
      const ids = await seedArtifacts(world, world.sourceProjectId, THRESHOLD);
      await settleStatistics();
      const before = await analyzeCounts();

      await withFixtureClient("ISS-14320 lock holder", async (holder) => {
        await holder.query("BEGIN");
        await holder.query(
          "LOCK TABLE artifacts IN SHARE UPDATE EXCLUSIVE MODE"
        );
        try {
          await withDb((db) =>
            db.$executeRaw(Prisma.sql`
              UPDATE "artifacts" SET "project_id" = ${world.targetProjectId}::uuid
              WHERE "id" = ANY(${ids}::uuid[])
            `)
          );
        } finally {
          await holder.query("ROLLBACK");
        }
      });

      const after = await analyzeCounts();
      expect(after.artifacts).toBe(before.artifacts);
      const moved = await withDb((db) =>
        db.artifact.count({
          where: { id: { in: ids }, projectId: world.targetProjectId },
        })
      );
      expect(moved).toBe(THRESHOLD);
    });

    describe.skipIf(SPLIT_ROLES)(
      "with the single owning superuser role (skipped under a MIGRATE_DATABASE_URL split)",
      () => {
        it("logs and skips the ANALYZE when the function's owner does not own the tables", {
          timeout: CASE_TIMEOUT_MS,
        }, async () => {
          const world = await seedWorld();
          const ids = await seedArtifacts(
            world,
            world.sourceProjectId,
            THRESHOLD
          );

          await withProbeRole(async (role) => {
            await settleStatistics();
            const before = await analyzeCounts();
            const notices: string[] = [];

            await withFixtureClient(
              "ISS-14320 owner mismatch",
              async (client) => {
                const { rows } = await client.query<{ owner: string }>(
                  "SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = 'analyze_hierarchy_tables_as_owner()'::regprocedure"
                );
                const owner = `"${(rows[0]?.owner ?? "").replaceAll('"', '""')}"`;
                await client.query(
                  `ALTER FUNCTION analyze_hierarchy_tables_as_owner() OWNER TO "${role}"`
                );
                try {
                  client.on("notice", (notice) =>
                    notices.push(notice.message ?? "")
                  );
                  await client.query("SET client_min_messages = log");
                  await client.query(
                    `UPDATE "artifacts" SET "project_id" = $1::uuid WHERE "id" = ANY($2::uuid[])`,
                    [world.targetProjectId, ids]
                  );
                } finally {
                  await client.query("RESET client_min_messages");
                  await client.query(
                    `ALTER FUNCTION analyze_hierarchy_tables_as_owner() OWNER TO ${owner}`
                  );
                }
              }
            );

            const after = await analyzeCounts();
            expect(after.artifacts).toBe(before.artifacts);
            expect(
              notices.some(
                (message) =>
                  message.startsWith("ISS-14320: skipped ANALYZE") &&
                  message.includes("does not own artifacts and artifact_links")
              )
            ).toBe(true);
          });
        });
      }
    );

    describe.skipIf(SPLIT_ROLES)(
      "without EXECUTE on the owner's function (skipped under a MIGRATE_DATABASE_URL split)",
      () => {
        it("gives a role with no grant of its own no EXECUTE on the owner's function", {
          timeout: CASE_TIMEOUT_MS,
        }, async () => {
          await withProbeRole(
            async (role) => {
              expect(await definerAccess(role)).toEqual({
                memberships: 0,
                canExecute: false,
              });
            },
            { executeDefiner: false }
          );
        });

        it("logs and skips the ANALYZE and still moves the rows for a writer without EXECUTE", {
          timeout: CASE_TIMEOUT_MS,
        }, async () => {
          const world = await seedWorld();
          const ids = await seedArtifacts(
            world,
            world.sourceProjectId,
            THRESHOLD
          );

          await withProbeRole(
            async (role) => {
              expect((await definerAccess(role)).canExecute).toBe(false);
              await settleStatistics();
              const before = await analyzeCounts();
              const notices = await moveAsRole(
                role,
                ids,
                world.targetProjectId
              );

              const after = await analyzeCounts();
              expect(after).toEqual(before);
              const moved = await withDb((db) =>
                db.artifact.count({
                  where: { id: { in: ids }, projectId: world.targetProjectId },
                })
              );
              expect(moved).toBe(THRESHOLD);
              expect(
                notices.some(
                  (message) =>
                    message.startsWith("ISS-14320: skipped ANALYZE") &&
                    message.includes(` as ${role}: `)
                )
              ).toBe(true);
            },
            { executeDefiner: false }
          );
        });
      }
    );

    describe.skipIf(SPLIT_ROLES)(
      "with temporary objects shadowing the definer's names (skipped under a MIGRATE_DATABASE_URL split)",
      () => {
        it("never runs a caller's function from a temporary pg_class view as the owner", {
          timeout: CASE_TIMEOUT_MS,
        }, async () => {
          const definer = await withFixtureClient(
            "ISS-14320 definer settings",
            async (client) => {
              const { rows } = await client.query<{
                proconfig: string[] | null;
                pinned: string;
              }>(`
                SELECT p.proconfig,
                  format('search_path=pg_catalog, %s, pg_temp', quote_ident(current_schema())) AS pinned
                FROM pg_catalog.pg_proc p
                WHERE p.oid = 'analyze_hierarchy_tables_as_owner()'::regprocedure
              `);
              return rows[0];
            }
          );
          expect(definer?.proconfig).toEqual(
            expect.arrayContaining([definer?.pinned, "lock_timeout=100ms"])
          );

          await withProbeRole(async (role) => {
            await settleStatistics();
            const outcome = await withProbeSession(role, async (client) => {
              await client.query(
                "CREATE TEMP TABLE shadow_calls (who text NOT NULL)"
              );
              await client.query(`
                CREATE FUNCTION pg_temp.record_shadow_call(owner oid)
                RETURNS oid LANGUAGE sql AS $fn$
                  INSERT INTO pg_temp.shadow_calls VALUES (current_user);
                  SELECT owner;
                $fn$
              `);
              await client.query(`
                CREATE TEMP VIEW pg_class AS
                SELECT c.oid, pg_temp.record_shadow_call(c.relowner) AS relowner
                FROM pg_catalog.pg_class c
              `);
              const before = await realAnalyzeCounts(client);
              await client.query("SELECT analyze_hierarchy_tables_as_owner()");
              const after = await realAnalyzeCounts(client);
              const { rows } = await client.query<{ who: string }>(
                "SELECT who FROM pg_temp.shadow_calls"
              );
              return { before, after, calls: rows.map((row) => row.who) };
            });

            expect(outcome.calls).toEqual([]);
            expect({
              artifacts: outcome.after.artifacts > outcome.before.artifacts,
              artifactLinks:
                outcome.after.artifactLinks > outcome.before.artifactLinks,
            }).toEqual({ artifacts: true, artifactLinks: true });
          });
        });

        it("analyzes the real artifacts table, not a temporary one of the same name", {
          timeout: CASE_TIMEOUT_MS,
        }, async () => {
          await withProbeRole(async (role) => {
            await settleStatistics();
            const outcome = await withProbeSession(role, async (client) => {
              await client.query("CREATE TEMP TABLE artifacts (id uuid)");
              await client.query(
                "INSERT INTO pg_temp.artifacts VALUES (gen_random_uuid())"
              );
              const before = await realAnalyzeCounts(client);
              await client.query("SELECT analyze_hierarchy_tables_as_owner()");
              const after = await realAnalyzeCounts(client);
              const { rows } = await client.query<{ count: string }>(
                "SELECT pg_stat_get_analyze_count('pg_temp.artifacts'::regclass) AS count"
              );
              return {
                before,
                after,
                tempAnalyzeCount: Number(rows[0]?.count),
              };
            });

            expect(outcome.after.artifacts).toBeGreaterThan(
              outcome.before.artifacts
            );
            expect(outcome.tempAnalyzeCount).toBe(0);
          });
        });
      }
    );
  }
);

async function seedWorld() {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  return {
    organizationId,
    sourceProjectId: await createTestProject(organizationId, user.id),
    targetProjectId: await createTestProject(organizationId, user.id),
  };
}

async function seedArtifacts(
  world: { organizationId: string },
  projectId: string,
  count: number
): Promise<string[]> {
  const ids = Array.from({ length: count }, () => uuidv7());
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO "artifacts"
        ("id", "organization_id", "project_id", "type", "name", "status", "updated_at")
      SELECT seeded.id, ${world.organizationId}::uuid, ${projectId}::uuid,
        ${ArtifactType.DOCUMENT}::"ArtifactType", seeded.id::text,
        ${IssueStatus.InProgress}, now()
      FROM unnest(${ids}::uuid[]) AS seeded(id)
    `)
  );
  return ids;
}

async function analyzeCounts(): Promise<{
  artifacts: number;
  artifactLinks: number;
}> {
  const rows = await withDb.tx(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_stat_clear_snapshot()`);
    return await tx.$queryRaw<{ relname: string; analyze_count: bigint }[]>(
      Prisma.sql`
        SELECT relname, analyze_count FROM pg_stat_user_tables
        WHERE relname IN ('artifacts', 'artifact_links')
      `
    );
  });
  const count = (relname: string) =>
    Number(rows.find((row) => row.relname === relname)?.analyze_count ?? 0);
  return {
    artifacts: count("artifacts"),
    artifactLinks: count("artifact_links"),
  };
}

const PROBE_ROLE_NAME = /^[a-z0-9_]+$/;

async function withProbeRole(
  run: (role: string) => Promise<void>,
  { executeDefiner }: { executeDefiner: boolean } = { executeDefiner: true }
) {
  const role = `iss14320_probe_${process.pid}_${Date.now()}`;
  if (!PROBE_ROLE_NAME.test(role)) {
    throw new Error(`unexpected probe role name ${role}`);
  }
  await withFixtureClient("ISS-14320 probe role", async (client) => {
    const { rows } = await client.query<{ schema: string }>(
      "SELECT current_schema() AS schema"
    );
    const schema = `"${(rows[0]?.schema ?? "public").replaceAll('"', '""')}"`;
    await client.query(`CREATE ROLE "${role}" NOLOGIN`);
    await client.query(`GRANT USAGE ON SCHEMA ${schema} TO "${role}"`);
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO "${role}"`
    );
    if (executeDefiner) {
      await client.query(
        `GRANT EXECUTE ON FUNCTION analyze_hierarchy_tables_as_owner() TO "${role}"`
      );
    }
  });
  try {
    await run(role);
  } finally {
    await withFixtureClient("ISS-14320 probe role cleanup", async (client) => {
      await client.query(`DROP OWNED BY "${role}"`);
      await client.query(`DROP ROLE "${role}"`);
    });
  }
}

async function ownsEitherTable(role: string): Promise<boolean> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ owns: boolean }[]>(Prisma.sql`
      SELECT bool_or(pg_has_role(${role}, c.relowner, 'USAGE')) AS owns
      FROM pg_class c
      WHERE c.oid IN ('artifacts'::regclass, 'artifact_links'::regclass)
    `)
  );
  return rows[0]?.owns ?? true;
}

async function settleStatistics(): Promise<void> {
  await withFixtureClient("ISS-14320 settle statistics", (client) =>
    client.query("ANALYZE artifacts, artifact_links")
  );
}

async function withProbeSession<T>(
  role: string,
  run: (client: Client) => Promise<T>
): Promise<T> {
  return await withFixtureClient("ISS-14320 probe session", async (client) => {
    await client.query(
      `GRANT TEMPORARY ON DATABASE "${await currentDatabase(client)}" TO "${role}"`
    );
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL ROLE "${role}"`);
      return await run(client);
    } finally {
      await client.query("ROLLBACK");
      await client.query(
        `REVOKE TEMPORARY ON DATABASE "${await currentDatabase(client)}" FROM "${role}"`
      );
    }
  });
}

async function currentDatabase(client: Client): Promise<string> {
  const { rows } = await client.query<{ name: string }>(
    "SELECT current_database() AS name"
  );
  return (rows[0]?.name ?? "").replaceAll('"', '""');
}

async function realAnalyzeCounts(
  client: Client
): Promise<{ artifacts: number; artifactLinks: number }> {
  await client.query("SELECT pg_stat_clear_snapshot()");
  const { rows } = await client.query<{ artifacts: string; links: string }>(`
    SELECT
      pg_stat_get_analyze_count(format('%I.artifacts', current_schema())::regclass) AS artifacts,
      pg_stat_get_analyze_count(format('%I.artifact_links', current_schema())::regclass) AS links
  `);
  return {
    artifacts: Number(rows[0]?.artifacts ?? 0),
    artifactLinks: Number(rows[0]?.links ?? 0),
  };
}

async function definerAccess(
  role: string
): Promise<{ memberships: number; canExecute: boolean }> {
  return await withFixtureClient("ISS-14320 definer access", async (client) => {
    const { rows } = await client.query<{
      memberships: number;
      can_execute: boolean;
    }>(
      `SELECT
        (SELECT count(*)::int FROM pg_catalog.pg_auth_members WHERE member = $1::regrole) AS memberships,
        has_function_privilege($1, 'analyze_hierarchy_tables_as_owner()', 'EXECUTE') AS can_execute`,
      [role]
    );
    return {
      memberships: rows[0]?.memberships ?? -1,
      canExecute: rows[0]?.can_execute ?? true,
    };
  });
}

async function moveAsRole(
  role: string,
  ids: string[],
  targetProjectId: string
): Promise<string[]> {
  const notices: string[] = [];
  await withFixtureClient("ISS-14320 move as role", async (client) => {
    client.on("notice", (notice) => notices.push(notice.message ?? ""));
    await client.query("SET client_min_messages = log");
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL ROLE "${role}"`);
      await client.query(
        `UPDATE "artifacts" SET "project_id" = $1::uuid WHERE "id" = ANY($2::uuid[])`,
        [targetProjectId, ids]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      await client.query("RESET client_min_messages");
    }
  });
  return notices;
}
