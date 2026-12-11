import { randomUUID } from "node:crypto";
import {
  AttachmentPurpose,
  AttachmentUploadError,
  AttachmentUploadResponseErrorCode,
} from "@repo/api/src/types/attachment";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createReceiptRouteHarness,
  receiptRouteParams,
  receiptRouteRequest,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

const { BUCKET, deletedObjectKeys } = vi.hoisted(() => ({
  BUCKET: "iss-10578-budget-bucket",
  deletedObjectKeys: [] as string[],
}));

vi.mock(
  "@/lib/attribution-evidence-policy-feature",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/attribution-evidence-policy-feature")
    >()),
    isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
  })
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);
vi.mock("@repo/aws", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/aws")>()),
  getSignedUploadUrl: (key: string) =>
    Promise.resolve(`https://upload.test/${key}`),
  resolveS3Credentials: () => Promise.resolve(),
  putAttachmentObject: () => Promise.resolve(),
  deleteArtifact: (key: string) => {
    deletedObjectKeys.push(key);
    return Promise.resolve();
  },
}));
vi.mock("@repo/aws/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/aws/keys")>();
  return {
    ...actual,
    keys: () => ({
      ...actual.keys(),
      FILE_ATTACHMENTS_BUCKET: BUCKET,
    }),
  };
});

import { POST as createInlineImage } from "@/app/documents/[id]/attachments/images/route";
import { POST as requestUpload } from "@/app/documents/[id]/attachments/route";
import {
  DOCUMENT_ATTACHMENT_BYTE_BUDGET,
  documentAttachmentByteBudgetLockIdentity,
  writeWithinDocumentAttachmentByteBudget,
} from "@/app/documents/attachment-byte-budget";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64").byteLength;
const MAX_INT32 = 2_147_483_647;
const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-10578 per-document attachment byte budget",
  () => {
    afterEach(async () => {
      deletedObjectKeys.splice(0);
      await harness.cleanup();
    });

    it("signed upload: accepts the request that fills the budget exactly and refuses one byte more", async () => {
      const { documentId, organizationId, userId } = await seed();
      const usedBytes = DOCUMENT_ATTACHMENT_BYTE_BUDGET - 10;
      await seedRows({ documentId, organizationId, userId }, usedBytes);

      const refused = await postSignedUpload(documentId, 11);
      expect(refused.status).toBe(413);
      expect(await refused.json()).toMatchObject({
        success: false,
        code: AttachmentUploadResponseErrorCode.ByteBudgetExceeded,
        details: { budgetBytes: DOCUMENT_ATTACHMENT_BYTE_BUDGET, usedBytes },
      });
      expect(await sumBytes(documentId)).toBe(usedBytes);

      const accepted = await postSignedUpload(documentId, 10);
      expect(accepted.status).toBe(200);
      expect(await sumBytes(documentId)).toBe(DOCUMENT_ATTACHMENT_BYTE_BUDGET);
    });

    it("signed upload: rows the reconcile sweep marked absent do not count against the budget", async () => {
      const { documentId, organizationId, userId } = await seed();
      await seedRows(
        { documentId, organizationId, userId },
        DOCUMENT_ATTACHMENT_BYTE_BUDGET,
        { reconcileAbsent: true }
      );

      const response = await postSignedUpload(documentId, 1024);

      expect(response.status).toBe(200);
    });

    it("signed upload: another document's bytes do not count against this document", async () => {
      const world = await seed();
      const fullDocumentId = await harness.seedDocument(world, "Full budget");
      await seedRows(
        { ...world, documentId: fullDocumentId },
        DOCUMENT_ATTACHMENT_BYTE_BUDGET
      );

      const fresh = await postSignedUpload(world.documentId, 1024);
      const full = await postSignedUpload(fullDocumentId, 1024);

      expect(fresh.status).toBe(200);
      expect(full.status).toBe(413);
    });

    it("inline image: refuses past the budget, stores no row, and removes the written object", async () => {
      const { documentId, organizationId, userId } = await seed();
      const usedBytes = DOCUMENT_ATTACHMENT_BYTE_BUDGET - PNG_BYTES + 1;
      await seedRows({ documentId, organizationId, userId }, usedBytes);

      const response = await createInlineImage(
        receiptRouteRequest(
          "POST",
          `/documents/${documentId}/attachments/images`,
          {
            filename: "pixel.png",
            mimeType: "image/png",
            dataBase64: PNG_BASE64,
          }
        ),
        receiptRouteParams({ id: documentId })
      );

      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({
        success: false,
        code: AttachmentUploadResponseErrorCode.ByteBudgetExceeded,
        details: { budgetBytes: DOCUMENT_ATTACHMENT_BYTE_BUDGET, usedBytes },
      });
      expect(await sumBytes(documentId)).toBe(usedBytes);
      expect(deletedObjectKeys).toEqual([
        expect.stringMatching(`^attachments/${organizationId}/${documentId}/`),
      ]);
    });

    it("serializes concurrent writers so two uploads cannot both spend the last bytes", async () => {
      const { documentId, organizationId, userId } = await seed();
      await seedRows(
        { documentId, organizationId, userId },
        DOCUMENT_ATTACHMENT_BYTE_BUDGET - 100
      );
      const input = { documentId, organizationId, sizeBytes: 60 };
      let releaseFirst: () => void = () => undefined;
      const firstMayCommit = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let markFirstEntered: () => void = () => undefined;
      const firstEntered = new Promise<void>((resolve) => {
        markFirstEntered = resolve;
      });

      const first = writeWithinDocumentAttachmentByteBudget(input, async () => {
        markFirstEntered();
        await firstMayCommit;
        return await insertRow({ documentId, userId }, 60);
      });
      await firstEntered;
      const second = writeWithinDocumentAttachmentByteBudget(
        input,
        async () => {
          releaseFirst();
          return await insertRow({ documentId, userId }, 60);
        }
      );
      await waitForAdvisoryLockWaiterOrRelease(documentId, firstMayCommit);
      releaseFirst();

      const results = await Promise.all([first, second]);

      expect(results.map((result) => result.ok)).toEqual([true, false]);
      expect(results[1]).toEqual({
        ok: false,
        error: {
          type: AttachmentUploadError.ByteBudgetExceeded,
          budgetBytes: DOCUMENT_ATTACHMENT_BYTE_BUDGET,
          usedBytes: DOCUMENT_ATTACHMENT_BYTE_BUDGET - 40,
        },
      });
    });
  }
);

async function seed() {
  const world = await harness.seedWorld();
  const documentId = await harness.seedDocument(world, "Byte budget");
  return { ...world, documentId };
}

function postSignedUpload(documentId: string, sizeBytes: number) {
  return requestUpload(
    receiptRouteRequest("POST", `/documents/${documentId}/attachments`, {
      filename: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes,
      purpose: AttachmentPurpose.Context,
    }),
    receiptRouteParams({ id: documentId })
  );
}

async function seedRows(
  target: { documentId: string; organizationId: string; userId: string },
  totalBytes: number,
  options: { reconcileAbsent?: boolean } = {}
): Promise<void> {
  const sizes: number[] = [];
  for (let left = totalBytes; left > 0; left -= MAX_INT32) {
    sizes.push(Math.min(left, MAX_INT32));
  }
  await withDb((db) =>
    db.fileAttachment.createMany({
      data: sizes.map((sizeBytes, index) => ({
        artifactId: target.documentId,
        bucket: BUCKET,
        key: `attachments/${target.organizationId}/${target.documentId}/seed-${index}`,
        filename: `seed-${index}.mp4`,
        mimeType: "video/mp4",
        sizeBytes,
        createdById: target.userId,
        purpose: AttachmentPurpose.Context,
        reconcileAbsent: options.reconcileAbsent ?? false,
      })),
    })
  );
}

function insertRow(
  target: { documentId: string; userId: string },
  sizeBytes: number
) {
  return withDb((db) =>
    db.fileAttachment.create({
      data: {
        artifactId: target.documentId,
        bucket: BUCKET,
        key: `race-${randomUUID()}`,
        filename: "race.mp4",
        mimeType: "video/mp4",
        sizeBytes,
        createdById: target.userId,
        purpose: AttachmentPurpose.Context,
      },
      select: { id: true },
    })
  );
}

async function sumBytes(documentId: string): Promise<number> {
  const usage = await withDb((db) =>
    db.fileAttachment.aggregate({
      where: { artifactId: documentId, reconcileAbsent: false },
      _sum: { sizeBytes: true },
    })
  );
  return usage._sum.sizeBytes ?? 0;
}

async function waitForAdvisoryLockWaiterOrRelease(
  documentId: string,
  released: Promise<void>
): Promise<void> {
  const lockIdentity = documentAttachmentByteBudgetLockIdentity(documentId);
  let isReleased = false;
  released.then(() => {
    isReleased = true;
  });
  for (let probe = 0; probe < 2000 && !isReleased; probe += 1) {
    const waiters = await withDb(
      (db) =>
        db.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*) AS count FROM pg_locks
           WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
             AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
             AND ((classid::bigint << 32) | objid::bigint)
                 = hashtextextended(${lockIdentity}, 0::bigint)`
    );
    if ((waiters[0]?.count ?? 0n) > 0n) {
      return;
    }
  }
  if (!isReleased) {
    throw new Error("second writer neither waited on the lock nor wrote");
  }
}
