import { FirstOpenSeedState } from "@repo/realtime-contract/doc-sync-internal";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  probeFirstOpenSeed: vi.fn(),
  seedIfNeverStored: vi.fn(),
  getLatest: vi.fn(),
  scheduleFullReanchorAfterSeed: vi.fn(),
}));

vi.mock("../internal-client", () => ({
  docSyncInternalClient: () => ({
    probeFirstOpenSeed: mocks.probeFirstOpenSeed,
    seedIfNeverStored: mocks.seedIfNeverStored,
  }),
}));
vi.mock("../../../documents/document-version-service", () => ({
  documentVersionService: { getLatest: mocks.getLatest },
}));
vi.mock("../../../comments/service/document-anchors/seed-reanchor", () => ({
  scheduleFullReanchorAfterSeed: mocks.scheduleFullReanchorAfterSeed,
}));

const { seedLatestVersionOnFirstOpen } = await import("../first-open-seed");

const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const DOCUMENT = { organizationId: ORG_ID, slug: "PRD-42", documentId: "d1" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.probeFirstOpenSeed.mockResolvedValue({
    ok: true,
    value: { state: FirstOpenSeedState.NeedsSeed },
  });
  mocks.getLatest.mockResolvedValue({ version: 5, content: "# Latest" });
});

describe("seedLatestVersionOnFirstOpen re-anchoring", () => {
  it.each([
    ["applied", { ok: true, value: { applied: true, updateBytes: 9 } }],
    ["timed out", { ok: false, failure: InternalCallFailure.Unreachable }],
    [
      "never sent",
      { ok: false, failure: InternalCallFailure.TokenUnavailable },
    ],
  ])("passes an apply that %s to the re-anchor", async (_label, answer) => {
    mocks.seedIfNeverStored.mockResolvedValue(answer);

    await seedLatestVersionOnFirstOpen(DOCUMENT);

    expect(mocks.scheduleFullReanchorAfterSeed).toHaveBeenCalledExactlyOnceWith(
      { organizationId: ORG_ID, artifactId: "d1" },
      answer
    );
  });

  it("schedules nothing for a document the probe found stored", async () => {
    mocks.probeFirstOpenSeed.mockResolvedValue({
      ok: true,
      value: { state: FirstOpenSeedState.Stored },
    });

    await seedLatestVersionOnFirstOpen(DOCUMENT);

    expect(mocks.scheduleFullReanchorAfterSeed).not.toHaveBeenCalled();
  });
});
