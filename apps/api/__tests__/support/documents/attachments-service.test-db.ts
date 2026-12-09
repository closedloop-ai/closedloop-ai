import { withDb } from "@repo/database";
import { type Mock, vi } from "vitest";
import {
  ARTIFACT_ID,
  makeAttachmentRecord,
} from "./attachments-service.test-fixtures";

export function installArtifactScopeThen(
  fileAttachment: Record<string, unknown>
): void {
  const mockWithDb = withDb as unknown as Mock;
  mockWithDb
    .mockImplementationOnce((callback: (db: unknown) => unknown) =>
      callback({
        artifact: { findFirst: vi.fn().mockResolvedValue({ id: ARTIFACT_ID }) },
      })
    )
    .mockImplementationOnce((callback: (db: unknown) => unknown) =>
      callback({ fileAttachment })
    );
}

export function setupUploadDb({
  artifactId = ARTIFACT_ID,
  createdRecord = makeAttachmentRecord({ id: "new-attach-direct" }),
  fileCreate = vi.fn().mockResolvedValue(createdRecord),
  limitDeleteMany = vi.fn().mockResolvedValue({ count: 0 }),
}: {
  artifactId?: string | null;
  createdRecord?: ReturnType<typeof makeAttachmentRecord>;
  fileCreate?: ReturnType<typeof vi.fn>;
  limitDeleteMany?: ReturnType<typeof vi.fn>;
} = {}) {
  (withDb as unknown as Mock).mockImplementation(
    (callback: (db: unknown) => unknown) =>
      callback({
        artifact: {
          findFirst: vi
            .fn()
            .mockResolvedValue(artifactId === null ? null : { id: artifactId }),
        },
        fileAttachment: {
          create: fileCreate,
        },
        oAuthRateLimit: {
          deleteMany: limitDeleteMany,
        },
      })
  );
}
