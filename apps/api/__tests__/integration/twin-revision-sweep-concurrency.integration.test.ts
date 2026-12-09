import { createHash, randomUUID } from "node:crypto";
import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  sweepTwinComponentRevisions,
  type TwinRevisionSweepResult,
} from "@/app/agent-components/twin-revision-sweep/service";
import { acquireTwinReferenceWriterLock } from "@/app/agent-components/twin-revision-sweep/twin-reference-lock";
import { withoutBodyTwinVariants } from "@/app/desktop/components/sync/body-twin-variants";
import { desktopComponentsSyncService } from "@/app/desktop/components/sync/service";
import { searchIndexService } from "@/app/search/search-index-service";
import { desktopAgentComponentsPayloadSchema } from "@/lib/desktop-agent-sessions-schema";

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();
const SESSION_ID = randomUUID();
const SKILL = AgentComponentKind.Skill;
const COMPONENT_KEY = "review";
const BODY = "# Review\n\nReview carefully.\n";
const WHOLE_FILE = `---\nname: review\ndescription: Review code\n---\n\n${BODY}`;
const WHOLE_FILE_HASH = createHash("sha256").update(WHOLE_FILE).digest("hex");
const TWIN_HASH = embeddedBodyDigest(
  harnessEmbeddedDefinitionBody(WHOLE_FILE),
  SKILL
);

const hasDatabase = Boolean(process.env.DATABASE_URL);

function sweep() {
  return sweepTwinComponentRevisions({ apply: true, organizationId: ORG_ID });
}

function twinExists(): Promise<boolean> {
  return withDb(async (db) =>
    Boolean(
      await db.agentComponentVersion.findFirst({
        where: { organizationId: ORG_ID, contentHash: TWIN_HASH },
        select: { id: true },
      })
    )
  );
}

describe.skipIf(!hasDatabase)(
  "twin revision sweep vs a concurrent usage writer (ISS-14345)",
  () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.createMany({
          data: {
            id: ORG_ID,
            clerkId: `clerk_org_${ORG_ID}`,
            name: "Twin Sweep Lock Org",
            slug: `twin-sweep-lock-${ORG_ID}`,
          },
        });
        await db.user.createMany({
          data: {
            id: USER_ID,
            organizationId: ORG_ID,
            clerkId: `clerk_user_${USER_ID}`,
            email: `twin-sweep-${USER_ID}@example.com`,
          },
        });
        await db.computeTarget.createMany({
          data: {
            id: COMPUTE_TARGET_ID,
            organizationId: ORG_ID,
            userId: USER_ID,
            machineName: "twin-sweep-machine",
            platform: "darwin",
          },
        });
        await db.artifact.createMany({
          data: {
            id: SESSION_ID,
            organizationId: ORG_ID,
            type: ArtifactType.SESSION,
            name: "Twin sweep session",
            slug: `twin-sweep-session-${SESSION_ID.slice(0, 8)}`,
            status: SESSION_STATUS.ACTIVE,
          },
        });
        await db.sessionDetail.createMany({
          data: {
            organizationId: ORG_ID,
            artifactId: SESSION_ID,
            computeTargetId: COMPUTE_TARGET_ID,
            externalSessionId: `twin-sweep-${SESSION_ID}`,
            harness: "claude",
            sessionStartedAt: new Date("2026-11-01T00:00:00Z"),
            sessionUpdatedAt: new Date("2026-11-01T01:00:00Z"),
            lastActivityAt: new Date("2026-11-01T01:00:00Z"),
          },
        });
        await db.agentComponentVersion.createMany({
          data: [
            {
              organizationId: ORG_ID,
              componentKind: SKILL,
              componentKey: COMPONENT_KEY,
              contentHash: WHOLE_FILE_HASH,
              content: WHOLE_FILE,
            },
            {
              organizationId: ORG_ID,
              componentKind: SKILL,
              componentKey: COMPONENT_KEY,
              contentHash: TWIN_HASH,
              content: BODY,
            },
          ],
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.agentComponentSessionUsage.deleteMany({
          where: { agentSessionId: SESSION_ID },
        });
        await db.agentComponent.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.agentComponentVersion.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.sessionDetail.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.computeTarget.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.user.deleteMany({ where: { organizationId: ORG_ID } });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    it("keeps a twin an uncommitted usage row names, then keeps it as referenced once the row commits", async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let signalWritten: () => void = () => undefined;
      const written = new Promise<void>((resolve) => {
        signalWritten = resolve;
      });
      const writer = withDb.tx(
        async (tx) => {
          await acquireTwinReferenceWriterLock(tx, ORG_ID);
          await tx.agentComponentSessionUsage.createMany({
            data: {
              agentSessionId: SESSION_ID,
              componentKind: SKILL,
              componentKey: COMPONENT_KEY,
              componentVersionHash: TWIN_HASH,
              invocationCount: 1,
            },
          });
          signalWritten();
          await gate;
        },
        { timeout: 15_000 }
      );
      await written;

      const whileWriting = await sweep();
      release();
      await writer;

      expect(whileWriting).toMatchObject({ deleted: 0, keptBusy: 1 });
      expect(await twinExists()).toBe(true);

      const afterCommit = await sweep();
      expect(afterCommit).toMatchObject({
        deleted: 0,
        keptBusy: 0,
        keptReferenced: 1,
      });
      expect(await twinExists()).toBe(true);
    });

    it("deletes the twin once nothing names it and no writer holds the lock", async () => {
      await withDb((db) =>
        db.agentComponentSessionUsage.deleteMany({
          where: { agentSessionId: SESSION_ID },
        })
      );

      expect(await sweep()).toMatchObject({ deleted: 1, keptBusy: 0 });
      expect(await twinExists()).toBe(false);
    });

    it.each([false, true])(
      "protects a primary inventory reference through the real sync transaction, receipts=%s",
      async (recorded) => {
        await withDb(async (db) => {
          await db.agentComponent.deleteMany({
            where: { organizationId: ORG_ID },
          });
          await db.agentComponentVersion.createMany({
            data: {
              organizationId: ORG_ID,
              componentKind: SKILL,
              componentKey: COMPONENT_KEY,
              contentHash: TWIN_HASH,
              content: BODY,
            },
            skipDuplicates: true,
          });
        });
        vi.spyOn(searchIndexService, "indexManyAfterCommit").mockImplementation(
          () => undefined
        );
        vi.spyOn(
          searchIndexService,
          "removeManyAfterCommit"
        ).mockImplementation(() => undefined);
        let signalEntered: () => void = () => undefined;
        let rejectEntered: (reason: unknown) => void = () => undefined;
        const entered = new Promise<void>((resolve, reject) => {
          signalEntered = () => resolve();
          rejectEntered = (reason) => reject(reason);
        });
        let release: () => void = () => undefined;
        const released = new Promise<void>((resolve) => {
          release = () => resolve();
        });
        const runTransaction = withDb.tx;
        let first = true;
        const delayedTransaction: typeof withDb.tx = (callback, options) =>
          runTransaction(async (tx) => {
            const pause = first;
            first = false;
            const value = await callback(tx);
            if (pause) {
              signalEntered();
              await released;
            }
            return value;
          }, options);
        vi.spyOn(withDb, "tx").mockImplementation(delayedTransaction);
        const writer = desktopComponentsSyncService.sync(
          {
            clerkUserId: null,
            organizationId: ORG_ID,
            userId: USER_ID,
            computeTargetId: COMPUTE_TARGET_ID,
            payload: desktopAgentComponentsPayloadSchema.parse({
              schemaVersion: 1,
              batchId: randomUUID(),
              syncMode: "incremental",
              componentCount: 1,
              components: [
                {
                  externalId: "skill::review",
                  componentKind: SKILL,
                  componentKey: COMPONENT_KEY,
                  contentHash: TWIN_HASH,
                },
              ],
            }),
          },
          recorded ? async () => undefined : undefined
        );
        writer.catch(rejectEntered);
        let whileWriting: TwinRevisionSweepResult | undefined;
        try {
          await entered;
          whileWriting = await sweep();
        } finally {
          release();
        }
        expect((await writer).ok).toBe(true);
        expect(whileWriting).toMatchObject({ deleted: 0, keptBusy: 1 });
        expect(await twinExists()).toBe(true);
        expect(await sweep()).toMatchObject({
          deleted: 0,
          keptBusy: 0,
          keptReferenced: 1,
        });
      },
      10_000
    );

    it.each([false, true])(
      "sweeps a whole-file fingerprint twin only without its primary inventory reference, referenced=%s",
      async (referenced) => {
        const componentKey = `whole-fingerprint-${referenced}`;
        const fingerprint = usageScopeHashForContent(WHOLE_FILE, SKILL);
        if (!fingerprint) {
          throw new Error("Fixture must have a definition fingerprint");
        }
        await withDb(async (db) => {
          await db.agentComponentVersion.createMany({
            data: [WHOLE_FILE_HASH, fingerprint].map((contentHash) => ({
              organizationId: ORG_ID,
              componentKind: SKILL,
              componentKey,
              content: WHOLE_FILE,
              contentHash,
            })),
          });
          if (referenced) {
            await db.agentComponent.createMany({
              data: {
                organizationId: ORG_ID,
                computeTargetId: COMPUTE_TARGET_ID,
                componentKind: SKILL,
                externalComponentId: `skill::${componentKey}`,
                componentKey,
                contentHash: fingerprint,
              },
            });
          }
          await db.agentComponentSessionUsage.createMany({
            data: {
              agentSessionId: SESSION_ID,
              componentKind: SKILL,
              componentKey,
              componentVersionHash: fingerprint,
              invocationCount: 7,
            },
          });
        });
        await sweep();
        const persisted = await withDb(async (db) => ({
          revisions: await db.agentComponentVersion.findMany({
            where: { organizationId: ORG_ID, componentKey },
            select: { contentHash: true },
          }),
          usage: await db.agentComponentSessionUsage.findMany({
            where: { agentSessionId: SESSION_ID, componentKey },
            select: { componentVersionHash: true, invocationCount: true },
          }),
        }));
        expect(
          persisted.revisions.map((row) => row.contentHash).sort()
        ).toEqual(
          (referenced
            ? [WHOLE_FILE_HASH, fingerprint]
            : [WHOLE_FILE_HASH]
          ).sort()
        );
        expect(persisted.usage).toEqual([
          { componentVersionHash: fingerprint, invocationCount: 7 },
        ]);
      },
      10_000
    );

    it("finds a stored whole-file sibling beyond the first revision page", async () => {
      const family = {
        organizationId: ORG_ID,
        componentKind: SKILL,
        componentKey: "paged",
        source: "",
      };
      const pagedBody = "# Paged\n\nReview a paged family.\n";
      const pagedWholeFile = WHOLE_FILE.replace(BODY, pagedBody);
      await withDb((db) =>
        db.agentComponentVersion.createMany({
          data: [
            ...Array.from({ length: 101 }, (_, i) => ({
              ...family,
              id: `00000000-0000-7000-8000-${String(i + 1).padStart(12, "0")}`,
              content: "Unverifiable retained fragment",
              contentHash: embeddedBodyDigest(`Other body ${i}`, SKILL),
            })),
            {
              ...family,
              id: "ffffffff-ffff-7fff-8fff-ffffffffffff",
              content: pagedWholeFile,
              contentHash: createHash("sha256")
                .update(pagedWholeFile)
                .digest("hex"),
            },
          ],
        })
      );
      const retained = await withDb((db) =>
        withoutBodyTwinVariants(
          db,
          [
            {
              ...family,
              content: pagedBody,
              contentHash: embeddedBodyDigest(
                harnessEmbeddedDefinitionBody(pagedWholeFile),
                SKILL
              ),
              usageScopeHash: null,
            },
          ],
          []
        )
      );
      expect(retained).toEqual([]);
    }, 10_000);
  }
);
