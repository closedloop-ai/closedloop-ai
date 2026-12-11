import { DocSyncRequestKind } from "@repo/database";
import { keys } from "@repo/database/keys";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const docSync = vi.hoisted(() => ({ seedVersion: vi.fn() }));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({ seedVersion: docSync.seedVersion }),
}));

import {
  createPublishTestDocument,
  readPublishLatestRequest,
  recordPublishLatest,
} from "@/__tests__/support/doc-sync/publish-latest.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import { claimDueDocSyncRequests } from "@/app/doc-sync/outbox/request-queue";
import { documentVersionService } from "@/app/documents/document-version-service";
import {
  drainClaimedPublishLatest,
  drainPublishLatestForArtifact,
} from "./publish-latest-drain";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

describeIfDb("a Save Version over a pending publish request", () => {
  let organizationId: string;
  let userId: string;
  let projectId: string;

  beforeAll(async () => {
    organizationId = await tracker.create();
    userId = (await createTestUser(organizationId)).id;
    projectId = await createTestProject(organizationId, userId);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    docSync.seedVersion.mockReset().mockResolvedValue({
      ok: true,
      value: { applied: true, stale: false, updateBytes: 10 },
    });
  });

  function createDocument(contents: string[]) {
    return createPublishTestDocument(
      { organizationId, projectId, userId },
      contents
    );
  }

  function saveVersion(artifactId: string, content: string) {
    return documentVersionService.createNewVersion(
      artifactId,
      organizationId,
      userId,
      content,
      undefined,
      { publishLatest: false }
    );
  }

  it("removes the document's publish request, so no later drain seeds the saved version, and leaves another document's", async () => {
    const document = await createDocument(["# One"]);
    const other = await createDocument(["# Other"]);
    await recordPublishLatest(organizationId, document.id);
    await recordPublishLatest(organizationId, other.id);

    await saveVersion(document.id, "# Saved");

    expect(await readPublishLatestRequest(document.id)).toBeNull();
    expect(await readPublishLatestRequest(other.id)).not.toBeNull();
    expect(await drainPublishLatestForArtifact(document.id)).toBeNull();
    expect(docSync.seedVersion).not.toHaveBeenCalled();
  });

  it("leaves a drain that claimed the request before it nothing to seed or settle", async () => {
    const document = await createDocument(["# One"]);
    await recordPublishLatest(organizationId, document.id);
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.PUBLISH_LATEST],
      artifactId: document.id,
    });
    if (!claim) {
      throw new Error("expected the publish request to be claimed");
    }

    await saveVersion(document.id, "# Saved");

    expect(await drainClaimedPublishLatest(claim)).toBe(
      DocSyncDrainOutcome.StaleClaim
    );
    expect(docSync.seedVersion).not.toHaveBeenCalled();
    expect(await readPublishLatestRequest(document.id)).toBeNull();
  });

  it("leaves nothing to retry when it lands while the drain's seed fails", async () => {
    const document = await createDocument(["# One"]);
    await recordPublishLatest(organizationId, document.id);
    docSync.seedVersion.mockImplementationOnce(async () => {
      await saveVersion(document.id, "# Saved");
      return { ok: false, failure: InternalCallFailure.Unreachable };
    });

    expect(await drainPublishLatestForArtifact(document.id)).toBe(
      DocSyncDrainOutcome.StaleClaim
    );

    expect(docSync.seedVersion).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(organizationId, document.slug),
      { markdown: "# One", version: 1 }
    );
    expect(await readPublishLatestRequest(document.id)).toBeNull();
  });
});
