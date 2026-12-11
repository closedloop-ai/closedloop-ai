import { AttachmentPurpose } from "@repo/api/src/types/attachment";
import { getSignedUploadUrl, resolveS3Credentials } from "@repo/aws";
import { withDb } from "@repo/database";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { setupUploadDb } from "@/__tests__/support/documents/attachments-service.test-db";
import {
  ARTIFACT_ID,
  MOCK_CUID,
  ORG_ID,
  USER_ID,
} from "@/__tests__/support/documents/attachments-service.test-fixtures";
import { attachmentsService } from "../attachments-service";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  ArtifactType: { DOCUMENT: "DOCUMENT" },
}));
vi.mock("@/app/documents/attachment-byte-budget", async () =>
  (
    await import(
      "@/__tests__/support/documents/attachment-byte-budget.test-mocks"
    )
  ).admitAllByteBudgetMock()
);
vi.mock("@repo/aws", () => ({
  deleteArtifact: vi.fn(),
  getSignedDownloadUrl: vi.fn(),
  getSignedDownloadUrlWithDisposition: vi.fn(),
  getSignedUploadUrl: vi.fn(),
  putAttachmentObject: vi.fn(),
  resolveS3Credentials: vi.fn(),
}));
vi.mock("@repo/aws/keys", () => ({
  keys: () => ({ FILE_ATTACHMENTS_BUCKET: "test-bucket" }),
}));
vi.mock("@paralleldrive/cuid2", () => ({ createId: () => MOCK_CUID }));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const mockWithDbTx = (withDb as unknown as Mock & { tx: Mock }).tx;

describe("attachmentsService.requestDirectUpload credential resolution", () => {
  let inLimiterTransaction = false;
  let calls: { call: string; inLimiterTransaction: boolean }[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    calls = [];
    setupUploadDb();
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => {
        inLimiterTransaction = true;
        try {
          return await callback({
            oAuthRateLimit: {
              create: vi.fn().mockResolvedValue({}),
              findUnique: vi.fn().mockResolvedValue(null),
            },
          });
        } finally {
          inLimiterTransaction = false;
        }
      }
    );
    (resolveS3Credentials as Mock).mockImplementation(() => {
      calls.push({ call: "resolveCredentials", inLimiterTransaction });
      return Promise.resolve();
    });
    (getSignedUploadUrl as Mock).mockImplementation(() => {
      calls.push({ call: "sign", inLimiterTransaction });
      return Promise.resolve("https://s3.example.com/upload-url");
    });
  });

  afterEach(() => {
    inLimiterTransaction = false;
  });

  it("resolves S3 credentials before the limiter transaction and presigns inside it", async () => {
    const result = await attachmentsService.requestDirectUpload(
      ARTIFACT_ID,
      ORG_ID,
      USER_ID,
      "report.pdf",
      "application/pdf",
      4096,
      AttachmentPurpose.Context
    );

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      { call: "resolveCredentials", inLimiterTransaction: false },
      { call: "sign", inLimiterTransaction: true },
    ]);
  });
});
