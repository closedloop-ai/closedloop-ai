import { randomUUID } from "node:crypto";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  SourceAccessState,
  SourceOccurrenceType,
  withDb,
} from "@repo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureDefinitionVersion,
  recordDefinitionSourceOccurrence,
  registerDefinitionVersion,
} from "../../app/definition-registry/service";
import { desktopComponentsSyncService } from "../../app/desktop/components/sync/service";

const ORG_A = randomUUID();
const ORG_B = randomUUID();
const USER_A = randomUUID();
const TARGET_A = randomUUID();

async function seedOrg(orgId: string, userId: string, targetId: string) {
  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: orgId,
        clerkId: `clerk_org_${orgId}`,
        name: "Registry Test Org",
        slug: `registry-test-${orgId}`,
      },
    });
    await db.user.create({
      data: {
        id: userId,
        organizationId: orgId,
        clerkId: `clerk_user_${userId}`,
        email: `seed.${userId}@example.com`,
        firstName: "Seed",
        lastName: "User",
      },
    });
    await db.computeTarget.create({
      data: {
        id: targetId,
        organizationId: orgId,
        userId,
        machineName: "seed-machine",
        platform: "darwin",
      },
    });
  });
}

beforeAll(async () => {
  await seedOrg(ORG_A, USER_A, TARGET_A);
  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: ORG_B,
        clerkId: `clerk_org_${ORG_B}`,
        name: "Registry Test Org B",
        slug: `registry-test-${ORG_B}`,
      },
    });
  });
});

afterAll(async () => {
  await withDb(async (db) => {
    const orgIds = [ORG_A, ORG_B];
    await db.sourceOccurrence.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.definitionVersion.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.computeTarget.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.user.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  });
});

describe("registerDefinitionVersion (real Postgres)", () => {
  it("upserts one DefinitionVersion per (org, fingerprint); a whitespace edit splits, orgs isolate", async () => {
    const content = "# Realdb Skill\nline\n";
    const edited = "# Realdb Skill\n line\n";

    const { definitionHash } = computeDefinitionHash({
      frontmatter: "",
      body: content,
      kind: "skill",
    });

    await withDb(async (db) => {
      const id1 = await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        computeTargetId: TARGET_A,
        installPath: "/a/SKILL.md",
      });
      const id2 = await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        computeTargetId: TARGET_A,
        installPath: "/a/SKILL.md",
      });
      expect(id2).toBe(id1);

      const idEdited = await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content: edited,
        computeTargetId: TARGET_A,
        installPath: "/a/SKILL.md",
      });
      expect(idEdited).not.toBe(id1);

      const idB = await registerDefinitionVersion(db, {
        organizationId: ORG_B,
        componentKind: "skill",
        content,
      });
      expect(idB).not.toBe(id1);
    });

    await withDb(async (db) => {
      const orgAForHash = await db.definitionVersion.findMany({
        where: { organizationId: ORG_A, definitionHash },
      });
      expect(orgAForHash).toHaveLength(1);
      expect(orgAForHash[0]?.normalizerContractVersion).toBe(1);

      const occs = await db.sourceOccurrence.findMany({
        where: {
          organizationId: ORG_A,
          definitionVersionId: orgAForHash[0]?.id,
        },
      });
      expect(occs).toHaveLength(1);
      expect(occs[0]?.occurrenceType).toBe("local");
      expect(occs[0]?.repoFullName).toBe("");
      expect(occs[0]?.localPath).toBe("/a/SKILL.md");

      const crossOrg = await db.definitionVersion.findMany({
        where: { organizationId: ORG_A, id: undefined, definitionHash },
      });
      expect(crossOrg.every((r) => r.organizationId === ORG_A)).toBe(true);

      const bothOrgs = await db.definitionVersion.findMany({
        where: { definitionHash, organizationId: { in: [ORG_A, ORG_B] } },
      });
      expect(bothOrgs).toHaveLength(2);
    });
  });

  it("serializes concurrent null-target provenance and preserves its observation window", async () => {
    const content = "# Concurrent Repository Evidence\n";
    const older = new Date("2026-01-01T00:00:00.000Z");
    const newer = new Date("2026-03-01T00:00:00.000Z");
    const definitionVersionId = await withDb((db) =>
      ensureDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        observedAt: newer,
      })
    );

    await Promise.all([
      withDb((db) =>
        recordDefinitionSourceOccurrence(db, {
          organizationId: ORG_A,
          definitionVersionId,
          occurrenceType: SourceOccurrenceType.repository,
          accessState: SourceAccessState.inaccessible,
          computeTargetId: null,
          installPath: null,
          repoFullName: "closedloop-ai/closedloop-ai",
          repoPath: ".claude/skills/example/SKILL.md",
          repoCommit: "abc123",
          observedAt: older,
        })
      ),
      withDb((db) =>
        recordDefinitionSourceOccurrence(db, {
          organizationId: ORG_A,
          definitionVersionId,
          occurrenceType: SourceOccurrenceType.repository,
          accessState: SourceAccessState.accessible,
          computeTargetId: null,
          installPath: null,
          repoFullName: "closedloop-ai/closedloop-ai",
          repoPath: ".claude/skills/example/SKILL.md",
          repoCommit: "abc123",
          observedAt: newer,
        })
      ),
    ]);

    await withDb(async (db) => {
      const occurrences = await db.sourceOccurrence.findMany({
        where: {
          organizationId: ORG_A,
          definitionVersionId,
          occurrenceType: SourceOccurrenceType.repository,
          repoFullName: "closedloop-ai/closedloop-ai",
          repoPath: ".claude/skills/example/SKILL.md",
          repoCommit: "abc123",
          computeTargetId: null,
        },
      });
      expect(occurrences).toHaveLength(1);
      expect(occurrences[0]?.firstSeenAt).toEqual(older);
      expect(occurrences[0]?.lastSeenAt).toEqual(newer);
      expect(occurrences[0]?.accessState).toBe(SourceAccessState.accessible);
    });
  });

  it("pack (null compute target) occurrence: the atomic INSERT … ON CONFLICT dedupes an idempotent re-register to ONE row and writes one occurrence per distinct pack (FEA-3909)", async () => {
    const content = "# Realdb Pack Member\n\nreusable body.\n";
    const packA = randomUUID();
    const packB = randomUUID();
    const { definitionHash } = computeDefinitionHash({
      frontmatter: "",
      body: content,
      kind: "skill",
    });

    let versionId = "";
    await withDb(async (db) => {
      versionId = await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        occurrenceType: SourceOccurrenceType.pack,
        packId: packA,
      });
      const again = await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        occurrenceType: SourceOccurrenceType.pack,
        packId: packA,
      });
      expect(again).toBe(versionId);
      await registerDefinitionVersion(db, {
        organizationId: ORG_A,
        componentKind: "skill",
        content,
        occurrenceType: SourceOccurrenceType.pack,
        packId: packB,
      });
    });

    await withDb(async (db) => {
      const version = await db.definitionVersion.findUnique({
        where: {
          organizationId_definitionHash: {
            organizationId: ORG_A,
            definitionHash,
          },
        },
      });
      expect(version?.id).toBe(versionId);

      const occs = await db.sourceOccurrence.findMany({
        where: {
          organizationId: ORG_A,
          definitionVersionId: versionId,
          occurrenceType: SourceOccurrenceType.pack,
        },
        orderBy: { packId: "asc" },
      });
      expect(occs).toHaveLength(2);
      expect(occs.map((o) => o.packId).sort()).toEqual([packA, packB].sort());
      for (const occ of occs) {
        expect(occ.computeTargetId).toBeNull();
        expect(occ.repoFullName).toBe("");
        expect(occ.repoPath).toBe("");
        expect(occ.repoCommit).toBe("");
        expect(occ.localPath).toBe("");
      }
    });
  });
});

describe("desktopComponentsSyncService.sync (real Postgres)", () => {
  it("creates a DefinitionVersion + SourceOccurrence and stamps definition_version_id on the coarse version row; re-sync is idempotent", async () => {
    const content = "# Synced Skill\nbody\n";
    const contentHash = "synced-hash-1";
    const { definitionHash } = computeDefinitionHash({
      frontmatter: "",
      body: content,
      kind: "skill",
    });

    const payload = {
      schemaVersion: 1 as const,
      batchId: randomUUID(),
      syncMode: "incremental" as const,
      componentCount: 1,
      components: [
        {
          externalId: "skill::synced",
          componentKind: "skill",
          harness: "claude",
          name: "Synced Skill",
          componentKey: "synced",
          content,
          contentHash,
          installPath: ".claude/skills/synced/SKILL.md",
          firstSeenAt: "2026-01-01T00:00:00.000Z",
          lastSeenAt: "2026-01-10T00:00:00.000Z",
          scannedAt: "2026-01-10T00:00:00.000Z",
        },
      ],
    };

    const input = {
      clerkUserId: null,
      computeTargetId: TARGET_A,
      organizationId: ORG_A,
      userId: USER_A,
      payload: payload as never,
    };

    const first = await desktopComponentsSyncService.sync(input);
    expect(first.ok).toBe(true);
    const second = await desktopComponentsSyncService.sync(input);
    expect(second.ok).toBe(true);

    await withDb(async (db) => {
      const version = await db.definitionVersion.findUnique({
        where: {
          organizationId_definitionHash: {
            organizationId: ORG_A,
            definitionHash,
          },
        },
      });
      expect(version).not.toBeNull();

      const coarse = await db.agentComponentVersion.findUnique({
        where: {
          organizationId_componentKind_componentKey_source_contentHash: {
            organizationId: ORG_A,
            componentKind: "skill",
            componentKey: "synced",
            source: "",
            contentHash,
          },
        },
      });
      expect(coarse?.definitionVersionId).toBe(version?.id);

      const occs = await db.sourceOccurrence.findMany({
        where: { definitionVersionId: version?.id, organizationId: ORG_A },
      });
      expect(occs).toHaveLength(1);
      expect(occs[0]?.computeTargetId).toBe(TARGET_A);
      expect(occs[0]?.localPath).toBe(".claude/skills/synced/SKILL.md");

      const editors = await db.definitionVersionEditor.findMany({
        where: { definitionVersionId: version?.id },
      });
      expect(editors).toEqual([]);
    });
  });

  it("ISS-14298: links a retained variant revision to its DefinitionVersion without a source occurrence", async () => {
    const primary = "# Variant Primary\nbody\n";
    const variant = "# Variant Retained\nolder body\n";
    const variantHash = computeDefinitionHash({
      frontmatter: "",
      body: variant,
      kind: "skill",
    }).definitionHash;
    const payload = {
      schemaVersion: 1 as const,
      batchId: randomUUID(),
      syncMode: "incremental" as const,
      componentCount: 1,
      components: [
        {
          externalId: "skill::variant-linked",
          componentKind: "skill",
          harness: "claude",
          name: "Variant Linked",
          componentKey: "variant-linked",
          content: primary,
          contentHash: "variant-primary-hash",
          installPath: ".claude/skills/variant-linked/SKILL.md",
          lastSeenAt: "2026-01-10T00:00:00.000Z",
          variants: [
            {
              contentHash: "variant-retained-hash",
              content: variant,
              format: "md",
              lastSeenAt: "2026-01-05T00:00:00.000Z",
            },
          ],
        },
      ],
    };
    const input = {
      clerkUserId: null,
      computeTargetId: TARGET_A,
      organizationId: ORG_A,
      userId: USER_A,
      payload: payload as never,
    };
    expect((await desktopComponentsSyncService.sync(input)).ok).toBe(true);
    expect((await desktopComponentsSyncService.sync(input)).ok).toBe(true);

    await withDb(async (db) => {
      const version = await db.definitionVersion.findUnique({
        where: {
          organizationId_definitionHash: {
            organizationId: ORG_A,
            definitionHash: variantHash,
          },
        },
      });
      expect(version?.content).toBe(variant);
      const coarse = await db.agentComponentVersion.findFirst({
        where: {
          organizationId: ORG_A,
          componentKey: "variant-linked",
          contentHash: "variant-retained-hash",
        },
      });
      expect(coarse?.definitionVersionId).toBe(version?.id);
      const occurrences = await db.sourceOccurrence.count({
        where: { definitionVersionId: version?.id },
      });
      expect(occurrences).toBe(0);
      const editors = await db.definitionVersionEditor.count({
        where: { definitionVersionId: version?.id },
      });
      expect(editors).toBe(0);
    });
  });

  it("does not register a version for a content-less component (older client stays unresolved)", async () => {
    const payload = {
      schemaVersion: 1 as const,
      batchId: randomUUID(),
      syncMode: "incremental" as const,
      componentCount: 1,
      components: [
        {
          externalId: "skill::no-content",
          componentKind: "skill",
          harness: "claude",
          name: "No Content",
          componentKey: "no-content",
          content: null,
          contentHash: null,
          lastSeenAt: "2026-01-10T00:00:00.000Z",
        },
      ],
    };

    const result = await desktopComponentsSyncService.sync({
      clerkUserId: null,
      computeTargetId: TARGET_A,
      organizationId: ORG_A,
      userId: USER_A,
      payload: payload as never,
    });
    expect(result.ok).toBe(true);

    await withDb(async (db) => {
      const comp = await db.agentComponent.findFirst({
        where: {
          organizationId: ORG_A,
          externalComponentId: "skill::no-content",
        },
      });
      expect(comp).not.toBeNull();
      const coarse = await db.agentComponentVersion.findFirst({
        where: { organizationId: ORG_A, componentKey: "no-content" },
      });
      expect(coarse).toBeNull();
    });
  });
});
