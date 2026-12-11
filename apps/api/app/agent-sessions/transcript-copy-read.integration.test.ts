import { Harness } from "@repo/api/src/types/agent-component";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  TranscriptAvailability,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  seedComputeTargetPair,
  seedSessionCopy,
} from "@/__tests__/support/agent-sessions/logical-session-copies.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { listSessionsByArtifactIds } from "./service/list-by-artifact-ids";
import {
  findAgentSessionDetail,
  readAgentSessionDetailInputs,
} from "./service/session-detail-read";
import { transcriptReadService } from "./transcript-read-service";

const organizations = createCommittedTestOrganizationTracker();
const OBSERVED_AT = new Date("2026-11-01T09:00:00Z");

describe.skipIf(!keys().DATABASE_URL)(
  "logical-session transcript reads",
  () => {
    afterEach(() => organizations.cleanup());

    it("reads a copy-only main through canonical detail, archive progress and download", async () => {
      const world = await seedWorld();
      const copyMain = await archive(world, world.copyTarget, "main", 48);
      await archive(world, world.copyTarget, "subagent:second", 12);

      const detail = await findAgentSessionDetail(world);
      const list = await listSessionsByArtifactIds(world.organizationId, [
        world.id,
      ]);
      expect
        .soft(list[0]?.transcriptDisposition)
        .toBe(TranscriptDisposition.Synced);
      expect.soft(detail?.transcripts).toEqual([
        expect.objectContaining({
          fileKey: "main",
          availability: TranscriptAvailability.Available,
        }),
        expect.objectContaining({
          fileKey: "subagent:second",
          availability: TranscriptAvailability.Available,
        }),
      ]);
      expect.soft(detail?.transcriptArchiveProgress).toMatchObject({
        archivedByteOffset: 60,
        observedByteSize: 60,
        fileCount: 2,
      });

      const { access, mintDownloadUrl } = await readMain(world);
      expect
        .soft(access?.files)
        .toEqual([
          expect.objectContaining({ fileKey: "main", url: signed(copyMain) }),
          expect.objectContaining({ fileKey: "subagent:second", url: null }),
        ]);
      expect(mintDownloadUrl).toHaveBeenCalledExactlyOnceWith(
        copyMain,
        "etag-48"
      );
      const targetOnly = await readMain({
        ...world,
        requestedTargetOnly: true,
      });
      expect(targetOnly.access?.files[0]?.availability).toBe(
        TranscriptAvailability.Missing
      );
      expect(targetOnly.mintDownloadUrl).not.toHaveBeenCalled();
    });

    it.each(["claude_code", "claude-code"])(
      "reads a sibling archive with the retained Claude spelling %s",
      async (sourceHarness) => {
        const world = await seedWorld();
        const copyMain = await archive(
          world,
          world.copyTarget,
          "main",
          48,
          sourceHarness
        );
        await archive(
          world,
          world.copyTarget,
          "subagent:wrong-harness",
          12,
          Harness.Codex
        );

        const detail = await findAgentSessionDetail(world);
        expect.soft(detail?.transcripts).toEqual([
          expect.objectContaining({
            fileKey: "main",
            availability: TranscriptAvailability.Available,
          }),
        ]);
        expect.soft(detail?.transcriptArchiveProgress).toMatchObject({
          archivedByteOffset: 48,
          fileCount: 1,
        });
        const list = await listSessionsByArtifactIds(world.organizationId, [
          world.id,
        ]);
        expect
          .soft(list[0]?.transcriptDisposition)
          .toBe(TranscriptDisposition.Synced);
        const { mintDownloadUrl } = await readMain(world);
        expect(mintDownloadUrl).toHaveBeenCalledExactlyOnceWith(
          copyMain,
          "etag-48"
        );
      }
    );

    it("prefers readable own content for a conflicting file key on either copy", async () => {
      const world = await seedWorld();
      const own = await archive(world, world.ownTarget, "main", 20);
      const copy = await archive(world, world.copyTarget, "main", 48);
      const detail = await findAgentSessionDetail(world);
      expect(detail?.transcriptArchiveProgress).toMatchObject({
        archivedByteOffset: 20,
        fileCount: 1,
      });
      const canonical = await readMain(world);
      expect(canonical.mintDownloadUrl).toHaveBeenCalledExactlyOnceWith(
        own,
        "etag-20"
      );
      expect(canonical.access?.files[0]?.rawSha256).toBe(sha(20));
      const sibling = await readMain({ ...world, id: world.copyId });
      expect(sibling.mintDownloadUrl).toHaveBeenCalledExactlyOnceWith(
        copy,
        "etag-48"
      );
      expect(sibling.access?.files[0]?.rawSha256).toBe(sha(48));
    });

    it("keeps target-only files when one detail batch contains a copied and an uncopied session", async () => {
      const world = await seedWorld();
      await archive(world, world.copyTarget, "main", 48);
      const externalSessionId = v7();
      const uncopied = await seedSessionCopy(
        world.organizationId,
        world.ownerId,
        {
          externalSessionId,
          computeTargetId: world.ownTarget,
          startedAt: OBSERVED_AT,
          cost: 0,
          input: 0,
          events: [],
        }
      );
      await archive(
        { ...world, externalSessionId },
        world.ownTarget,
        "main",
        20
      );
      const details = await readAgentSessionDetailInputs({
        organizationId: world.organizationId,
        ids: [world.id, uncopied],
      });
      expect(
        Object.fromEntries(
          details.map(({ record, transcriptRows }) => [
            record.artifactId,
            transcriptRows.map((row) => row.rawByteSize),
          ])
        )
      ).toEqual({ [world.id]: [48n], [uncopied]: [20n] });
    });

    it.each([
      "different owner",
      "different session",
      "sibling consent off",
      "sibling consent unknown",
      "canonical consent off",
    ])("does not serve the copy-only archive with %s", async (boundary) => {
      const world = await seedWorld(boundary);
      await archive(world, world.copyTarget, "main", 48);

      const detail = await findAgentSessionDetail(world);
      expect(detail?.transcripts).toEqual([
        expect.objectContaining({
          fileKey: "main",
          availability: TranscriptAvailability.Missing,
        }),
      ]);
      expect(detail?.transcriptArchiveProgress).toBeUndefined();
      const list = await listSessionsByArtifactIds(world.organizationId, [
        world.id,
      ]);
      expect(list[0]?.transcriptDisposition).toBe(
        TranscriptDisposition.Syncing
      );
      const { access, mintDownloadUrl } = await readMain(world);
      expect(access?.files).toEqual([
        expect.objectContaining({
          fileKey: "main",
          availability: TranscriptAvailability.Missing,
          url: null,
        }),
      ]);
      expect(mintDownloadUrl).not.toHaveBeenCalled();
    });
  }
);

async function seedWorld(boundary?: string) {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const { lower: ownTarget, higher: copyTarget } = await seedComputeTargetPair(
    organizationId,
    owner.id
  );
  let copyOwner = owner.id;
  if (boundary === "different owner") {
    copyOwner = (await createTestUser(organizationId)).id;
    await withDb((db) =>
      db.computeTarget.update({
        where: { id: copyTarget },
        data: { userId: copyOwner },
      })
    );
  }
  const externalSessionId = v7();
  const fixture = {
    externalSessionId,
    startedAt: OBSERVED_AT,
    cost: 0,
    input: 0,
    events: [],
  };
  const copyExternalId =
    boundary === "different session" ? v7() : externalSessionId;
  const id = await seedSessionCopy(organizationId, owner.id, {
    ...fixture,
    computeTargetId: ownTarget,
  });
  const copyId = await seedSessionCopy(organizationId, copyOwner, {
    ...fixture,
    computeTargetId: copyTarget,
    externalSessionId: copyExternalId,
  });
  await withDb((db) =>
    db.sessionDetail.updateMany({
      where: { artifactId: { in: [id, copyId] }, organizationId },
      data: { dataSyncLevel: DataSyncLevel.Full },
    })
  );
  if (boundary === "different owner" || boundary === "different session") {
    // An inconsistent copy link must still pass the reader's own scope checks.
    await withDb.tx(async (db) => {
      await db.sessionDetail.update({
        where: { artifactId: id, organizationId },
        select: { artifactId: true },
        data: { mergedLastActivityAt: OBSERVED_AT },
      });
      await db.sessionDetail.update({
        where: { artifactId: copyId, organizationId },
        select: { artifactId: true },
        data: { canonicalCopyId: id },
      });
    });
  }
  if (
    boundary === "sibling consent off" ||
    boundary === "canonical consent off" ||
    boundary === "sibling consent unknown"
  ) {
    const consentId = boundary === "canonical consent off" ? id : copyId;
    await withDb((db) =>
      db.sessionDetail.update({
        where: { artifactId: consentId, organizationId },
        select: { artifactId: true },
        data: {
          dataSyncLevel:
            boundary === "sibling consent unknown" ? null : DataSyncLevel.Off,
        },
      })
    );
  }
  return {
    organizationId,
    id,
    ownerId: owner.id,
    copyId,
    ownTarget,
    copyTarget,
    externalSessionId,
    copyExternalId,
  };
}

async function archive(
  world: Awaited<ReturnType<typeof seedWorld>>,
  computeTargetId: string,
  fileKey: string,
  size: number,
  sourceHarness: string = Harness.Claude
) {
  const externalSessionId =
    computeTargetId === world.copyTarget
      ? world.copyExternalId
      : world.externalSessionId;
  const objectStorageKey = `${world.organizationId}/${computeTargetId}/${externalSessionId}/${fileKey}`;
  await withDb((db) =>
    db.sessionTranscript.create({
      data: {
        organizationId: world.organizationId,
        computeTargetId,
        externalSessionId,
        sourceHarness,
        fileKey,
        objectStorageKey,
        uploadStatus: TranscriptUploadStatus.Uploaded,
        uploadedAt: OBSERVED_AT,
        lastObservedAt: OBSERVED_AT,
        storedEtag: `etag-${size}`,
        syncedByteOffset: BigInt(size),
        rawByteSize: BigInt(size),
        rawSha256: sha(size),
      },
    })
  );
  return objectStorageKey;
}

async function readMain(input: {
  id: string;
  organizationId: string;
  requestedTargetOnly?: boolean;
}) {
  const mintDownloadUrl = vi.fn(async (key: string, _etag: string | null) =>
    signed(key)
  );
  const access = await transcriptReadService.findTranscriptAccess({
    ...input,
    fileKey: "main",
    deps: { mintDownloadUrl },
  });
  return { access, mintDownloadUrl };
}

function signed(key: string): string {
  return `https://fixture.invalid/${key}`;
}

function sha(size: number): string {
  return size.toString(16).padStart(64, "0");
}
