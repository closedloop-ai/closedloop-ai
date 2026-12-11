import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { Prisma, TransactionClient } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captureSystemSessionStatusChange = vi.hoisted(() => vi.fn());
const captureSystemSessionMetadataChange = vi.hoisted(() => vi.fn());
vi.mock("@/lib/artifact-activity-recording", () => ({
  captureSystemSessionStatusChange,
  captureSystemSessionMetadataChange,
}));

import {
  captureCommittedSessionMetadata,
  writeSessionArtifactMetadata,
} from "./session-ingest-metadata-activity";

const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
const ARTIFACT_ID = "55555555-5555-4555-8555-555555555551";

const PROJECT_WRITE_PATTERN = /project_id\s*=/;

function fakeTx(status: string | null = SESSION_STATUS.INACTIVE) {
  const $queryRaw = vi.fn().mockResolvedValue([
    {
      artifactId: ARTIFACT_ID,
      status: SESSION_STATUS.ACTIVE,
      afterStatus: status,
    },
  ]);
  const findFirst = vi
    .fn()
    .mockResolvedValue(status === null ? null : { status });
  const tx = {
    $queryRaw,
    artifact: { findFirst },
  } as unknown as TransactionClient;
  return { tx, $queryRaw, findFirst };
}

describe("Session ingest metadata activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("locks the org-scoped prior Session row before its write", async () => {
    const { tx, $queryRaw } = fakeTx();

    await expect(
      writeSessionArtifactMetadata(tx, {
        organizationId: ORGANIZATION_ID,
        artifactId: ARTIFACT_ID,
        status: SESSION_STATUS.INACTIVE,
        name: "Session",
      })
    ).resolves.toEqual({
      artifactId: ARTIFACT_ID,
      status: SESSION_STATUS.ACTIVE,
      afterStatus: SESSION_STATUS.INACTIVE,
    });
    expect($queryRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        values: [
          ARTIFACT_ID,
          ORGANIZATION_ID,
          ArtifactType.Session,
          SESSION_STATUS.INACTIVE,
          "Session",
          expect.any(Date),
        ],
      })
    );
  });

  it("never writes the session's project", async () => {
    const { tx, $queryRaw } = fakeTx();

    await writeSessionArtifactMetadata(tx, {
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
      status: SESSION_STATUS.INACTIVE,
      name: "Session",
    });

    const statement: Prisma.Sql = $queryRaw.mock.calls[0][0];
    expect(PROJECT_WRITE_PATTERN.test(statement.text)).toBe(false);
  });

  it("captures the committed status transition without another directory read", async () => {
    const { tx, findFirst } = fakeTx(SESSION_STATUS.INACTIVE);
    const prior = {
      artifactId: ARTIFACT_ID,
      status: SESSION_STATUS.ACTIVE,
      afterStatus: SESSION_STATUS.INACTIVE,
    };

    await captureCommittedSessionMetadata(
      tx,
      ORGANIZATION_ID,
      prior,
      ARTIFACT_ID
    );

    expect(findFirst).not.toHaveBeenCalled();
    expect(captureSystemSessionStatusChange).toHaveBeenCalledWith({
      tx,
      organizationId: ORGANIZATION_ID,
      artifactId: ARTIFACT_ID,
      before: SESSION_STATUS.ACTIVE,
      after: SESSION_STATUS.INACTIVE,
    });
    expect(captureSystemSessionMetadataChange).not.toHaveBeenCalled();
  });

  it("does not compare a replaced or newly created artifact with an old row", async () => {
    const { tx, findFirst } = fakeTx();

    await captureCommittedSessionMetadata(
      tx,
      ORGANIZATION_ID,
      null,
      ARTIFACT_ID
    );
    await captureCommittedSessionMetadata(
      tx,
      ORGANIZATION_ID,
      {
        artifactId: "other-artifact",
        status: SESSION_STATUS.ACTIVE,
        afterStatus: SESSION_STATUS.INACTIVE,
      },
      ARTIFACT_ID
    );

    expect(findFirst).not.toHaveBeenCalled();
    expect(captureSystemSessionStatusChange).not.toHaveBeenCalled();
    expect(captureSystemSessionMetadataChange).not.toHaveBeenCalled();
  });

  it("fails the ingest transaction if the persisted Session disappears", async () => {
    const { tx } = fakeTx(null);

    await expect(
      captureCommittedSessionMetadata(
        tx,
        ORGANIZATION_ID,
        {
          artifactId: ARTIFACT_ID,
          status: SESSION_STATUS.ACTIVE,
          afterStatus: null,
        },
        ARTIFACT_ID
      )
    ).rejects.toThrow("ingested Session metadata missing after its write");
  });
});
