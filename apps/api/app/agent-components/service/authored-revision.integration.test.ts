import { createHash, randomUUID } from "node:crypto";
import { withDb } from "@repo/database";
import { carriesRedactionMarker } from "@repo/lib/security/redact-definition-content";
import { SYNTHETIC_GITHUB_TOKEN } from "@repo/lib/security/synthetic-secrets.test-helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTHORED_REVISION_SOURCE } from "../authored-revision-source";
import { agentComponentsService } from "../service";

const ORG_A = randomUUID();
const ORG_B = randomUUID();
const USER_A = randomUUID();
const USER_B = randomUUID();
const TARGET_A = randomUUID();
const KIND = "subagent";
const KEY = "fork-reviewer";
const CURRENT_TEXT = "Installed reviewer body.\n";
const OLDER_TEXT = "Older reviewer body.\n";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const CURRENT_HASH = sha256(CURRENT_TEXT);
const OLDER_HASH = sha256(OLDER_TEXT);
const CONTENT_HASH_SLUG = `${KIND}::${CURRENT_HASH}`;
const NAME_SLUG = `${KIND}::${KEY}`;

function familyRows(organizationId: string) {
  return withDb((db) =>
    db.agentComponentVersion.findMany({
      where: { organizationId, componentKind: KIND, componentKey: KEY },
      orderBy: { contentHash: "asc" },
    })
  );
}

describe.skipIf(!process.env.DATABASE_URL)(
  "createAuthoredRevision against real Postgres",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        for (const [orgId, userId] of [
          [ORG_A, USER_A],
          [ORG_B, USER_B],
        ] as const) {
          await db.organization.create({
            data: {
              id: orgId,
              clerkId: `clerk_org_${orgId}`,
              name: "Fork revision org",
              slug: `fork-revision-${orgId}`,
            },
            select: { id: true },
          });
          await db.user.create({
            data: {
              id: userId,
              organizationId: orgId,
              clerkId: `clerk_user_${userId}`,
              email: `fork-revision-${userId}@example.com`,
            },
            select: { id: true },
          });
        }
        await db.computeTarget.create({
          data: {
            id: TARGET_A,
            organizationId: ORG_A,
            userId: USER_A,
            machineName: "fork-revision",
            platform: "darwin",
          },
          select: { id: true },
        });
        await db.agentComponent.create({
          data: {
            organizationId: ORG_A,
            computeTargetId: TARGET_A,
            componentKind: KIND,
            externalComponentId: `${KIND}:${KEY}`,
            name: KEY,
            componentKey: KEY,
            content: CURRENT_TEXT,
            contentHash: CURRENT_HASH,
          },
          select: { id: true },
        });
        await db.agentComponentVersion.createMany({
          data: [
            {
              organizationId: ORG_A,
              componentKind: KIND,
              componentKey: KEY,
              contentHash: CURRENT_HASH,
              content: CURRENT_TEXT,
              firstSeenAt: new Date("2026-06-02T00:00:00.000Z"),
              lastSeenAt: new Date("2026-06-02T00:00:00.000Z"),
            },
            {
              organizationId: ORG_A,
              componentKind: KIND,
              componentKey: KEY,
              contentHash: OLDER_HASH,
              content: OLDER_TEXT,
              firstSeenAt: new Date("2026-06-01T00:00:00.000Z"),
              lastSeenAt: new Date("2026-06-01T00:00:00.000Z"),
            },
          ],
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        for (const organizationId of [ORG_A, ORG_B]) {
          await db.agentComponentVersion.deleteMany({
            where: { organizationId },
          });
          await db.definitionVersion.deleteMany({ where: { organizationId } });
          await db.agentComponent.deleteMany({ where: { organizationId } });
          await db.computeTarget.deleteMany({ where: { organizationId } });
          await db.user.deleteMany({ where: { organizationId } });
          await db.organization.deleteMany({ where: { id: organizationId } });
        }
      });
    });

    it("saves a new revision in the same family, forked from the viewed one, leaving it and Current untouched", async () => {
      const editedText = "Installed reviewer body.\nEdited on the canvas.\n";
      const parentBefore = (await familyRows(ORG_A)).find(
        (row) => row.contentHash === OLDER_HASH
      );

      const result = await agentComponentsService.createAuthoredRevision({
        organizationId: ORG_A,
        userId: USER_A,
        slug: CONTENT_HASH_SLUG,
        content: editedText,
        forkedFromHash: OLDER_HASH,
      });

      expect(result).toEqual({ ok: true, value: { hash: sha256(editedText) } });
      const rows = await familyRows(ORG_A);
      expect(rows).toHaveLength(3);
      const fork = rows.find((row) => row.contentHash === sha256(editedText));
      expect(fork).toMatchObject({
        source: AUTHORED_REVISION_SOURCE,
        content: editedText,
        forkedFromVersionId: parentBefore?.id,
        authoredById: USER_A,
      });
      expect(rows.find((row) => row.contentHash === OLDER_HASH)).toStrictEqual(
        parentBefore
      );

      const editors = await withDb((db) =>
        db.definitionVersionEditor.findMany({
          where: { definitionVersionId: fork?.definitionVersionId ?? "" },
          select: { userId: true },
        })
      );
      expect(editors).toEqual([{ userId: USER_A }]);

      const installed = await withDb((db) =>
        db.agentComponent.findFirst({
          where: { organizationId: ORG_A, componentKey: KEY },
          select: { contentHash: true },
        })
      );
      expect(installed?.contentHash).toBe(CURRENT_HASH);

      const detail = await agentComponentsService.getDetailForOrg(
        ORG_A,
        CONTENT_HASH_SLUG
      );
      const forked = detail?.versions.find(
        (version) => version.hash === sha256(editedText)
      );
      expect(forked).toMatchObject({
        content: editedText,
        isCurrent: false,
        forkedFromHash: OLDER_HASH,
      });
      expect(
        detail?.versions.find((version) => version.hash === OLDER_HASH)
      ).not.toHaveProperty("forkedFromHash");
      expect(forked?.source).not.toBe(AUTHORED_REVISION_SOURCE);
      expect(detail?.collaborators).toEqual([
        `fork-revision-${USER_A}@example.com`,
      ]);
      expect(detail?.versions.filter((v) => v.isCurrent)).toEqual([
        expect.objectContaining({ hash: CURRENT_HASH }),
      ]);
    });

    it("stores a published secret redacted, hashed over the redacted text", async () => {
      const withSecret = `Use token ${SYNTHETIC_GITHUB_TOKEN} for pushes.\n`;

      const result = await agentComponentsService.createAuthoredRevision({
        organizationId: ORG_A,
        userId: USER_A,
        slug: NAME_SLUG,
        content: withSecret,
        forkedFromHash: CURRENT_HASH,
      });

      if (!result.ok) {
        throw new Error("publish was refused");
      }
      const stored = (await familyRows(ORG_A)).find(
        (row) => row.contentHash === result.value.hash
      );
      expect(stored?.content).not.toContain(SYNTHETIC_GITHUB_TOKEN);
      expect(carriesRedactionMarker(stored?.content ?? "")).toBe(true);
      expect(stored?.contentHash).toBe(sha256(stored?.content ?? ""));
      const definition = await withDb((db) =>
        db.definitionVersion.findUnique({
          where: { id: stored?.definitionVersionId ?? "" },
          select: { content: true },
        })
      );
      expect(definition?.content).not.toContain(SYNTHETIC_GITHUB_TOKEN);
    });

    it("stores secret-free text unchanged, with no redaction marker", async () => {
      const clean = "A reviewer body with nothing secret in it.\n";

      const result = await agentComponentsService.createAuthoredRevision({
        organizationId: ORG_A,
        userId: USER_A,
        slug: NAME_SLUG,
        content: clean,
        forkedFromHash: CURRENT_HASH,
      });

      expect(result).toEqual({ ok: true, value: { hash: sha256(clean) } });
      const stored = (await familyRows(ORG_A)).find(
        (row) => row.contentHash === sha256(clean)
      );
      expect(stored?.content).toBe(clean);
      expect(carriesRedactionMarker(stored?.content ?? "")).toBe(false);
    });

    it("resolves byte-identical text to the existing revision and writes nothing", async () => {
      const before = await familyRows(ORG_A);

      const identical = await agentComponentsService.createAuthoredRevision({
        organizationId: ORG_A,
        userId: USER_A,
        slug: NAME_SLUG,
        content: OLDER_TEXT,
        forkedFromHash: CURRENT_HASH,
      });

      expect(identical).toEqual({ ok: true, value: { hash: OLDER_HASH } });
      expect(await familyRows(ORG_A)).toStrictEqual(before);
    });

    it("refuses another organization's family, and a fork parent outside the family, writing nothing", async () => {
      const before = await familyRows(ORG_A);

      const crossOrg = await Promise.all(
        [CONTENT_HASH_SLUG, NAME_SLUG].map((slug) =>
          agentComponentsService.createAuthoredRevision({
            organizationId: ORG_B,
            userId: USER_B,
            slug,
            content: "Cross-org edit.\n",
            forkedFromHash: CURRENT_HASH,
          })
        )
      );
      const foreignParent = await agentComponentsService.createAuthoredRevision(
        {
          organizationId: ORG_A,
          userId: USER_A,
          slug: NAME_SLUG,
          content: "Unknown parent edit.\n",
          forkedFromHash: sha256("not in this family"),
        }
      );

      expect(crossOrg).toEqual([
        { ok: false, error: 404 },
        { ok: false, error: 404 },
      ]);
      expect(foreignParent).toEqual({ ok: false, error: 404 });
      expect(await familyRows(ORG_A)).toStrictEqual(before);
      expect(await familyRows(ORG_B)).toEqual([]);
    });
  }
);
