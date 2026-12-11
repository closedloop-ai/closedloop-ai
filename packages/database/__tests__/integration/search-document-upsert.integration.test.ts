import { randomUUID } from "node:crypto";
import { IssueStatus } from "@repo/api/src/types/document";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArtifactType } from "../../generated/enums";
import type { TransactionClient } from "../../index";
import { toSearchBackfillClient } from "../../scripts/backfill-search-documents";
import type { ProjectionRow } from "../../scripts/search-backfill-types";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";

const ORG_ID = randomUUID();

function row(overrides: Partial<ProjectionRow> = {}): ProjectionRow {
  return {
    organizationId: ORG_ID,
    entityType: SearchEntityType.Project,
    entityId: randomUUID(),
    title: "Widget rollout",
    body: "ship the widget",
    projectId: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: new Date("2026-08-08T12:00:00.000Z"),
    slug: null,
    entitySubtype: null,
    teamId: null,
    anchorEntityId: null,
    ...overrides,
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  "search_document raw upsert (integration)",
  () => {
    let ctx: EphemeralDbContext;
    let client: ReturnType<typeof toSearchBackfillClient>;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      client = toSearchBackfillClient(
        ctx.prisma as unknown as TransactionClient
      );
    });

    afterAll(async () => {
      await ctx.prisma.$executeRawUnsafe(
        'DELETE FROM "search_document" WHERE "organization_id" = $1::uuid',
        ORG_ID
      );
      await teardownEphemeralDb(ctx);
    });

    async function read(entityId: string) {
      const rows = await ctx.prisma.$queryRawUnsafe<
        Record<string, string | null>[]
      >(
        `SELECT "id"::text AS id, "title", "body",
                "project_id"::text AS project_id,
                "assignee_id"::text AS assignee_id,
                "team_id"::text AS team_id,
                "anchor_entity_id"::text AS anchor_entity_id,
                "tsv"::text AS tsv
           FROM "search_document"
          WHERE "organization_id" = $1::uuid AND "entity_id" = $2::uuid`,
        ORG_ID,
        entityId
      );
      return rows[0];
    }

    it("writes a row and reports how many it wrote", async () => {
      const r = row();

      const written = await client.upsertProjectionRows([r]);

      expect(written).toBe(1);
      const stored = await read(r.entityId);
      expect(stored?.title).toBe("Widget rollout");
      expect(stored?.body).toBe("ship the widget");
    });

    it("generates a PK that Postgres accepts as a uuid, versioned 7", async () => {
      const r = row();

      await client.upsertProjectionRows([r]);

      const id = String((await read(r.entityId))?.id);
      expect(id[14]).toBe("7");
    });

    it("writes absent optional ids as SQL NULL, not a string", async () => {
      const r = row();

      await client.upsertProjectionRows([r]);

      const stored = await read(r.entityId);
      expect(stored?.project_id).toBeNull();
      expect(stored?.assignee_id).toBeNull();
      expect(stored?.team_id).toBeNull();
      expect(stored?.anchor_entity_id).toBeNull();
    });

    it("round-trips every optional id when present", async () => {
      const projectId = randomUUID();
      const assigneeId = randomUUID();
      const teamId = randomUUID();
      const anchorEntityId = randomUUID();
      const r = row({ anchorEntityId, assigneeId, projectId, teamId });

      await client.upsertProjectionRows([r]);

      const stored = await read(r.entityId);
      expect(stored?.project_id).toBe(projectId);
      expect(stored?.assignee_id).toBe(assigneeId);
      expect(stored?.team_id).toBe(teamId);
      expect(stored?.anchor_entity_id).toBe(anchorEntityId);
    });

    it("is idempotent — a re-run updates in place rather than duplicating", async () => {
      const r = row({ title: "First" });

      await client.upsertProjectionRows([r]);
      const first = await read(r.entityId);
      await client.upsertProjectionRows([{ ...r, title: "Second" }]);

      const rows = await ctx.prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        'SELECT count(*) AS n FROM "search_document" WHERE "organization_id" = $1::uuid AND "entity_id" = $2::uuid',
        ORG_ID,
        r.entityId
      );
      expect(Number(rows[0].n)).toBe(1);
      const second = await read(r.entityId);
      expect(second?.title).toBe("Second");
      expect(second?.id).toBe(first?.id);
    });

    it("recomputes the Postgres-owned tsv column on update", async () => {
      const r = row({ body: "alpha", title: "alpha" });

      await client.upsertProjectionRows([r]);
      const before = String((await read(r.entityId))?.tsv);
      await client.upsertProjectionRows([
        { ...r, body: "omega", title: "omega" },
      ]);
      const after = String((await read(r.entityId))?.tsv);

      expect(before).toContain("alpha");
      expect(after).toContain("omega");
      expect(after).not.toContain("alpha");
    });

    it("separates the same entity id under different entity types", async () => {
      const entityId = randomUUID();

      await client.upsertProjectionRows([
        row({
          entityId,
          entityType: SearchEntityType.Project,
          title: "As project",
        }),
        row({ entityId, entityType: SearchEntityType.Loop, title: "As loop" }),
      ]);

      const rows = await ctx.prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        'SELECT count(*) AS n FROM "search_document" WHERE "organization_id" = $1::uuid AND "entity_id" = $2::uuid',
        ORG_ID,
        entityId
      );
      expect(Number(rows[0].n)).toBe(2);
    });

    it("writes a whole page in one statement", async () => {
      const page = Array.from({ length: 25 }, (_, i) =>
        row({ title: `Bulk ${i}` })
      );

      const written = await client.upsertProjectionRows(page);

      expect(written).toBe(25);
    });

    it("short-circuits an empty page without touching the database", async () => {
      await expect(client.upsertProjectionRows([])).resolves.toBe(0);
    });

    it("writes a document's current source status, not the page's", async () => {
      const documentId = randomUUID();
      await ctx.prisma.$executeRawUnsafe(
        `INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at)
         VALUES ($1::uuid, $2::uuid, $3::"ArtifactType", 'iss9938 upsert', $4, now(), now())`,
        documentId,
        ctx.organizationId,
        ArtifactType.DOCUMENT,
        IssueStatus.Done
      );
      const page = [
        row({
          organizationId: ctx.organizationId,
          entityType: SearchEntityType.Document,
          entityId: documentId,
          status: IssueStatus.InProgress,
        }),
      ];

      try {
        await client.upsertProjectionRows(page);
        expect(await readStatus()).toBe(IssueStatus.Done);
        await client.upsertProjectionRows(page);
        expect(await readStatus()).toBe(IssueStatus.Done);
      } finally {
        await ctx.prisma.$executeRawUnsafe(
          'DELETE FROM "search_document" WHERE "organization_id" = $1::uuid AND "entity_id" = $2::uuid',
          ctx.organizationId,
          documentId
        );
        await ctx.prisma.$executeRawUnsafe(
          'DELETE FROM "artifacts" WHERE "id" = $1::uuid',
          documentId
        );
      }

      async function readStatus() {
        const rows = await ctx.prisma.$queryRawUnsafe<
          { status: string | null }[]
        >(
          `SELECT "status" FROM "search_document"
            WHERE "organization_id" = $1::uuid AND "entity_type" = $2 AND "entity_id" = $3::uuid`,
          ctx.organizationId,
          SearchEntityType.Document,
          documentId
        );
        return rows[0]?.status;
      }
    });
  }
);
