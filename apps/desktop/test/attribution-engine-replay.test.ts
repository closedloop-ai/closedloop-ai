import {
  mkdtemp,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import {
  ATTRIBUTION_PROTOCOL_VERSION,
  Collection,
  ErrorCode,
  Outcome,
  RecipientKind,
} from "@repo/api/src/types/attribution-v1/constants";
import { offerIdentity } from "@repo/api/src/types/attribution-v1/transport";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { Harness } from "@repo/attribution-engine/model";
import { attributionEngineRelease } from "@repo/attribution-engine/release";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveAttributionWork } from "../src/main/attribution/attribution-derivation.js";
import { discoverAttributionTranscripts } from "../src/main/attribution/attribution-discovery.js";
import { replayAttribution } from "../src/main/attribution/attribution-replay.js";
import type { AttributionReplayContext } from "../src/main/attribution/attribution-service.js";
import {
  attributionHash,
  createAttributionStore,
} from "../src/main/attribution/attribution-store.js";
import { deriveInAttributionWorker } from "../src/main/attribution/attribution-worker-runner.js";
import { listAllTranscriptFiles } from "../src/main/collectors/claude/claude-home.js";
import { listAllRolloutFiles } from "../src/main/collectors/codex/codex-home.js";
import {
  subagentFileKey,
  TRANSCRIPT_MAIN_FILE_KEY,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

vi.mock("node:fs/promises", async (load) => {
  const actual = await load<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

vi.mock("../src/main/attribution/attribution-worker-runner.js", () => ({
  deriveInAttributionWorker: vi.fn(),
}));
vi.mock("../src/main/collectors/codex/codex-home.js", async (real) => ({
  ...(await real<
    typeof import("../src/main/collectors/codex/codex-home.js")
  >()),
  listAllRolloutFiles: vi.fn(),
  getCodexSessionsDir: () => directory,
  getCodexArchivedDir: () => directory,
}));
vi.mock("../src/main/collectors/claude/claude-home.js", async (real) => ({
  ...(await real<
    typeof import("../src/main/collectors/claude/claude-home.js")
  >()),
  listAllTranscriptFiles: vi.fn(),
  listClaudeSubagentTranscriptFiles: () => [],
}));
vi.mock("../src/main/collectors/parsing/transcript-sources.js", () => ({
  BUILTIN_TRANSCRIPT_SOURCES: [Harness.Codex, Harness.Claude].map(
    (harness) => ({ harness, sourceRoots: () => [directory] })
  ),
}));

const identity = { organizationId: "test-org", userId: "test-user" };
const targetId = "test-target";
const id = "main-session";
const childId = "child-session";
const timestamp = "2026-12-05T15:00:00.000Z";
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "desktop-attribution-"));
  vi.mocked(deriveInAttributionWorker)
    .mockReset()
    .mockImplementation(deriveAttributionWork);
  vi.mocked(listAllRolloutFiles).mockReset();
  vi.mocked(listAllTranscriptFiles).mockReset().mockReturnValue([]);
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(directory, { force: true, recursive: true });
});

describe("Desktop attribution history replay", () => {
  it("replays earlier work with a retained later push in the same worktree", async () => {
    const other = "other-worktree";
    const publisher = "publisher";
    const worktree = "/fixture/worktree";
    const earlier = join(directory, `${id}.jsonl`);
    const unrelated = join(directory, `${other}.jsonl`);
    const later = join(directory, `rollout-${publisher}.jsonl`);
    await writeFile(earlier, editTranscript(id, worktree));
    await writeFile(unrelated, editTranscript(other, "/fixture/unrelated"));
    vi.mocked(listAllTranscriptFiles).mockReturnValue([earlier, unrelated]);
    vi.mocked(listAllRolloutFiles).mockReturnValue([]);
    const run = createRun([id, other, publisher]);
    const allocations = async (sessionId: string) =>
      (await run.record(sessionId))?.result.rows.filter(
        (row) => row.collection === Collection.Allocations
      );
    await replayAttribution(run.context);
    const unknown = (await allocations(id))?.find(
      ({ payload }) => payload.recipient.kind === RecipientKind.Unknown
    );
    expect(unknown).toBeDefined();
    const unrelatedBefore = await allocations(other);

    await writeFile(later, pushTranscript(publisher, worktree));
    vi.mocked(listAllRolloutFiles).mockReturnValue([later]);
    await replayAttribution(run.context);
    expect((await run.record(publisher))?.evidence.pushes).toContainEqual(
      expect.objectContaining({
        branch: "feature/caption",
        repo: "example/display",
        worktree,
      })
    );
    await replayAttribution(run.context);
    expect(await allocations(id)).toContainEqual(
      expect.objectContaining({
        payload: expect.objectContaining({
          recipient: {
            kind: RecipientKind.Branch,
            id: "feature/caption",
            repo: "example/display",
          },
        }),
      })
    );
    expect(await allocations(other)).toEqual(unrelatedBefore);
  });
  it("routes compressed-only Codex history into replay and measures consumed logical bytes once", async () => {
    const plain = join(directory, "rollout-main-session.jsonl");
    const compressed = `${plain}.zst`;
    const base = transcript(id);
    const tail = '{"partial":';
    await writeFile(compressed, zstdCompressSync(`${base}${tail}`));
    vi.mocked(listAllRolloutFiles).mockReturnValue([compressed]);
    const { refs } = await discoverAttributionTranscripts();
    expect(refs).toEqual([
      {
        externalSessionId: id,
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        sourceHarness: Harness.Codex,
        sourcePath: compressed,
      },
    ]);
    const run = createRun([]);
    const post = vi.fn();
    const context = capableReceiver(run.context, () => 0, post);
    await replayAttribution(context);
    const first = await run.record(id);
    expect(first?.sourceCoverage).toEqual([
      {
        key: TRANSCRIPT_MAIN_FILE_KEY,
        consumedBytes: Buffer.byteLength(base),
        unreadBytes: Buffer.byteLength(tail),
      },
    ]);
    expect(post).not.toHaveBeenCalled();
    run.source.upsert(makeSyncedSession(id, timestamp));
    await writeFile(plain, `${base}${tail}`);
    vi.mocked(listAllRolloutFiles).mockReturnValue([compressed, plain]);
    await replayAttribution(context);
    const second = await run.record(id);
    expect(second?.result).toEqual(first?.result);
    expect(second?.result.manifest.extentBytes).toBe(Buffer.byteLength(base));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("retires neither a prior full result nor its source coverage after shrink or child loss", async () => {
    const plain = join(directory, "rollout-main-session.jsonl");
    const child = join(directory, "rollout-child-session.jsonl");
    const initial = transcript(id);
    const activity = measuredLine("extra", 14);
    await writeFile(plain, initial + activity);
    await writeFile(child, transcript(childId, id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([plain, child]);
    const run = createRun();
    await replayAttribution(run.context);
    const accepted = await run.record(id);
    expect(accepted?.sourceCoverage?.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        TRANSCRIPT_MAIN_FILE_KEY,
        subagentFileKey(childId),
      ])
    );
    const incumbent = await run.record(id);
    if (!incumbent) {
      throw new Error("Expected initial result");
    }
    const old = {
      ...incumbent,
      delivery: { generation: 0, attempts: 1, acknowledged: true },
      result: {
        ...incumbent.result,
        manifest: {
          ...incumbent.result.manifest,
          stamp: { ...attributionEngineRelease, modelVersion: 0 },
        },
      },
    };
    await run.store.write(id, old);
    const posted = vi.fn();
    const context = capableReceiver(run.context, () => 0, posted);
    await writeFile(plain, initial);
    await replayAttribution(context);
    expect(await run.record(id)).toEqual(old);
    await writeFile(plain, initial + activity);
    vi.mocked(listAllRolloutFiles).mockReturnValue([plain]);
    await replayAttribution(context);
    expect(await run.record(id)).toEqual(old);
    expect(posted).not.toHaveBeenCalled();
    vi.mocked(listAllRolloutFiles).mockReturnValue([plain, child]);
    await replayAttribution(context);
    const upgraded = await run.record(id);
    expect(upgraded?.result.manifest.inputRevision).toBe(
      old.result.manifest.inputRevision
    );
    expect(upgraded?.result.manifest.stamp).toEqual(attributionEngineRelease);
    await replayAttribution(context);
    expect(posted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        stamp: attributionEngineRelease,
        inputRevision: old.result.manifest.inputRevision,
      })
    );
  });

  it("keeps eligible sessions progressing past corrupt records and unchanged worker failures", async () => {
    const broken = ["fail-a", "fail-b", "fail-c", "fail-d"];
    const sessions = [...broken, id];
    const paths = await Promise.all(
      sessions.map(async (sessionId) => {
        const path = join(directory, `rollout-${sessionId}.jsonl`);
        await writeFile(path, transcript(sessionId));
        return path;
      })
    );
    vi.mocked(listAllRolloutFiles).mockReturnValue(paths);
    vi.mocked(deriveInAttributionWorker).mockImplementation((input) => {
      if (broken.includes(input.sessionId)) {
        return Promise.reject(new Error("Fixture unreadable input"));
      }
      return deriveAttributionWork(input);
    });
    const run = createRun(sessions);
    await run.store.records(vi.fn());
    const folder = join(
      directory,
      "attribution",
      attributionHash([identity.organizationId, identity.userId, targetId])
    );
    await writeFile(join(folder, "bad.json"), "{");
    await replayAttribution(run.context);
    await replayAttribution(run.context);
    await replayAttribution(run.context);
    expect(await run.record(id)).toBeDefined();
    expect(deriveInAttributionWorker).toHaveBeenCalledTimes(5);
    expect(run.context.reportStatus).toHaveBeenCalledWith(
      "Could not read a retained attribution result"
    );
  });

  it("retries the same retained offer after transcript loss and restart, then reoffers after reset", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const sent: ReturnType<typeof offerIdentity.parse>[] = [];
    let generation = 0;
    let dropReply = true;
    const context = capableReceiver(
      run.context,
      () => generation,
      (offer) => {
        sent.push(offer);
        if (dropReply) {
          throw new Error("Fixture reply lost");
        }
      }
    );
    await replayAttribution(context);
    expect((await run.record(id))?.delivery).toMatchObject({
      generation: 0,
      acknowledged: false,
      attempts: 0,
    });
    dropReply = false;
    await rm(path);
    vi.mocked(listAllRolloutFiles).mockReturnValue([]);
    const restarted = { ...context, state: {} };
    vi.setSystemTime(30_000);
    run.source.upsert({
      ...makeSyncedSession(id, timestamp),
      userId: "other-user",
      organizationId: "other-org",
    });
    await replayAttribution(restarted);
    expect(sent).toHaveLength(1);
    run.source.upsert(makeSyncedSession(id, timestamp));
    await replayAttribution(restarted);
    expect((await run.record(id))?.delivery).toMatchObject({
      generation: 0,
      acknowledged: true,
      attempts: 1,
    });
    await replayAttribution(restarted);
    generation = 1;
    await replayAttribution(restarted);
    expect((await run.record(id))?.delivery).toMatchObject({
      generation: 1,
      acknowledged: true,
      attempts: 1,
    });
    expect(sent).toHaveLength(3);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual({ ...sent[0], generation: 1 });
    expect(deriveInAttributionWorker).toHaveBeenCalledTimes(1);
  });

  it("keeps delivery independent when new input fails to rederive", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    const initial = transcript(id);
    await writeFile(path, initial);
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const post = vi
      .fn<
        (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined
      >()
      .mockImplementationOnce(() => {
        throw new Error("Fixture reply lost");
      })
      .mockImplementationOnce((offer) =>
        Response.json(
          {
            ...offer,
            protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
            outcome: Outcome.Error,
            code: ErrorCode.DigestMismatch,
          },
          { status: 422 }
        )
      );
    const context = capableReceiver(run.context, () => 0, post);
    await replayAttribution(context);
    await writeFile(path, initial + measuredLine("request-2", 4));
    vi.mocked(deriveInAttributionWorker).mockRejectedValueOnce(
      new Error("Unreadable input")
    );
    vi.setSystemTime(30_000);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(2);
    expect((await run.record(id))?.delivery?.acknowledged).toBe(false);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(3);
    const offers = post.mock.calls.map(([offer]) => offer);
    expect(offers[1]).toEqual(offers[0]);
    expect(offers[2]).toEqual(offers[0]);
    expect(deriveInAttributionWorker).toHaveBeenCalledTimes(2);
    expect((await run.record(id))?.delivery?.acknowledged).toBe(true);
  });

  it("adopts an equal-extent revision floor without acknowledging the offer and uses it only after an allocation change", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    const initial = transcript(id);
    await writeFile(path, initial);
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    const superseded = (
      offer: ReturnType<typeof offerIdentity.parse>,
      extentBytes: number
    ) =>
      Response.json({
        ...offer,
        protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
        outcome: Outcome.Superseded,
        acceptedExtentBytes: extentBytes,
        acceptedInputRevision: 7,
      });
    const post = vi
      .fn<
        (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined
      >()
      .mockImplementationOnce((offer) =>
        superseded(offer, offer.extentBytes + 1)
      )
      .mockImplementationOnce((offer) => superseded(offer, offer.extentBytes));
    let generation = 0;
    const context = capableReceiver(run.context, () => generation, post);
    await replayAttribution(context);
    expect((await run.record(id))?.revisionFloor).toBeUndefined();
    expect(context.reportRevisionAdoption).not.toHaveBeenCalled();
    generation = 1;
    await replayAttribution(context);
    expect(await run.record(id)).toMatchObject({
      delivery: { acknowledged: false, superseded: true },
      revisionFloor: { inputRevision: 7 },
    });
    expect((await run.record(id))?.result.manifest.inputRevision).toBe(1);
    expect(context.reportRevisionAdoption).toHaveBeenCalledTimes(1);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(2);
    const changed = initial.replace(
      measuredLine("request-1", 3),
      measuredLine("request-1", 4)
    );
    expect(changed.length).toBe(initial.length);
    await writeFile(path, changed);
    await utimes(path, new Date(timestamp), new Date(timestamp));
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[2]?.[0]).toMatchObject({
      extentBytes: Buffer.byteLength(initial),
      inputRevision: 8,
    });
    expect(context.reportRevisionAdoption).toHaveBeenCalledTimes(1);
  });

  it("honors history deferral and unsupported protocol without spending offer attempts", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const run = createRun();
    const replies = [
      (offer: ReturnType<typeof offerIdentity.parse>) =>
        Response.json({
          ...offer,
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.HistoryDeferred,
          retryAfterSeconds: 120,
        }),
      (_offer: ReturnType<typeof offerIdentity.parse>) =>
        Response.json(
          {
            protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
            outcome: Outcome.Error,
            code: ErrorCode.UnsupportedProtocol,
          },
          { status: 422 }
        ),
      (_offer: ReturnType<typeof offerIdentity.parse>) =>
        Response.json(
          {
            protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
            outcome: Outcome.Error,
            code: ErrorCode.DigestMismatch,
          },
          { status: 422 }
        ),
    ];
    const post = vi.fn((offer: ReturnType<typeof offerIdentity.parse>) =>
      replies.shift()?.(offer)
    );
    let generation = 0;
    const context = capableReceiver(run.context, () => generation, post);
    await replayAttribution(context);
    expect((await run.record(id))?.delivery).toMatchObject({
      attempts: 0,
      acknowledged: false,
    });
    vi.setSystemTime(119_999);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(1);
    vi.setSystemTime(120_000);
    await replayAttribution(context);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(2);
    expect((await run.record(id))?.delivery).toMatchObject({
      attempts: 0,
      acknowledged: false,
    });
    generation = 1;
    await replayAttribution(context);
    expect(post).toHaveBeenCalledTimes(3);
    expect((await run.record(id))?.delivery).toMatchObject({
      generation: 1,
      attempts: 1,
      acknowledged: false,
    });
  });

  it("withholds a prepared offer when its payer disappears during derivation", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    vi.mocked(deriveInAttributionWorker).mockImplementationOnce(
      async (input) => {
        const result = await deriveAttributionWork(input);
        run.source.deleteSession(id);
        return result;
      }
    );
    const post = vi.fn(() => undefined);
    const context = capableReceiver(run.context, () => 0, post);
    await replayAttribution(context);
    expect(post).not.toHaveBeenCalled();
    expect((await run.record(id))?.delivery).toBeUndefined();
    run.source.upsert(makeSyncedSession(id, timestamp));
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledOnce();
  });

  it("rechecks payer eligibility between pages and after restart", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    const post = vi
      .fn<
        (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined
      >()
      .mockImplementationOnce((offer) => {
        run.source.deleteSession(id);
        return Response.json({
          ...offer,
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.ContinuePaging,
        });
      });
    const context = capableReceiver(run.context, () => 0, post, 1800);
    await replayAttribution(context);
    expect(post).toHaveBeenCalledOnce();
    expect((await run.record(id))?.delivery).toBeUndefined();
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledOnce();
    run.source.upsert(makeSyncedSession(id, timestamp));
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("leaves a replacement offer unchanged when an earlier offer is echoed", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    const post = vi
      .fn<
        (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined
      >()
      .mockImplementationOnce((offer) =>
        Response.json({
          ...offer,
          generation: offer.generation + 1,
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.Accepted,
        })
      );
    const context = capableReceiver(run.context, () => 0, post);
    await replayAttribution(context);
    expect((await run.record(id))?.delivery).toBeUndefined();
    await replayAttribution(context);
    expect((await run.record(id))?.delivery).toMatchObject({
      acknowledged: true,
      attempts: 1,
    });
  });

  it("retries an unchanged input after a transient worker failure across restarts", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const run = createRun();
    vi.mocked(deriveInAttributionWorker).mockRejectedValueOnce(
      new Error("Worker unavailable")
    );
    await replayAttribution(run.context);
    vi.setSystemTime(29_999);
    await replayAttribution({ ...run.context, state: {} });
    expect(deriveInAttributionWorker).toHaveBeenCalledOnce();
    vi.setSystemTime(30_000);
    await replayAttribution({ ...run.context, state: {} });
    expect(await run.record(id)).toBeDefined();
    expect(deriveInAttributionWorker).toHaveBeenCalledTimes(2);
  });

  it("honors a typed retry deadline across restarts and separately backs off network errors", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const run = createRun();
    const post = vi
      .fn<
        (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined
      >()
      .mockImplementationOnce(() => {
        throw new Error("Network unavailable");
      })
      .mockImplementationOnce((offer) =>
        Response.json(
          {
            ...offer,
            protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
            outcome: Outcome.Error,
            code: ErrorCode.Retry,
            retryAfterSeconds: 120,
          },
          { status: 503 }
        )
      );
    const context = capableReceiver(run.context, () => 0, post);
    await replayAttribution(context);
    vi.setSystemTime(29_999);
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledOnce();
    vi.setSystemTime(30_000);
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledTimes(2);
    vi.setSystemTime(149_999);
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledTimes(2);
    vi.setSystemTime(150_000);
    await replayAttribution({ ...context, state: {} });
    expect(post).toHaveBeenCalledTimes(3);
    expect((await run.record(id))?.delivery?.acknowledged).toBe(true);
  });

  it("backs off mixed negotiation failures and resumes when transport recovers", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const run = createRun();
    const receiver = capableReceiver(
      run.context,
      () => 0,
      () => undefined
    );
    const receive = receiver.deps.fetch;
    const fetch = vi
      .fn<typeof globalThis.fetch>(receive)
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ malformed: true }));
    const context = { ...receiver, deps: { ...receiver.deps, fetch } };
    await replayAttribution(context);
    await replayAttribution(context);
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const time of [30_000, 90_000, 210_000]) {
      vi.setSystemTime(time);
      await replayAttribution(context);
    }
    expect(fetch.mock.calls.map(([, request]) => request?.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "GET",
      "POST",
    ]);
    expect((await run.record(id))?.delivery?.acknowledged).toBe(true);
  });

  it.each([401, 403, 404, 502, 503])(
    "re-drives an offer after repeated HTTP %i without charging it",
    async (status) => {
      const path = join(directory, "rollout-main-session.jsonl");
      await writeFile(path, transcript(id));
      vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(0);
      const run = createRun();
      const post = vi.fn<() => Response | undefined>();
      for (let i = 0; i < 3; i += 1) {
        post.mockReturnValueOnce(new Response(null, { status }));
      }
      const context = capableReceiver(run.context, () => 0, post);
      for (const time of [0, 30_000, 90_000]) {
        vi.setSystemTime(time);
        await replayAttribution(context);
      }
      expect(post).toHaveBeenCalledTimes(3);
      expect((await run.record(id))?.delivery).toMatchObject({
        acknowledged: false,
        attempts: 0,
      });
      vi.setSystemTime(210_000);
      await replayAttribution({ ...context, state: {} });
      expect(post).toHaveBeenCalledTimes(4);
      expect((await run.record(id))?.delivery?.acknowledged).toBe(true);
    }
  );

  it("re-arms negotiation after three identical gateway failures", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    vi.useFakeTimers({ toFake: ["Date"] });
    const run = createRun();
    const post = vi.fn();
    const receiver = capableReceiver(run.context, () => 0, post);
    const fetch = vi.fn<typeof globalThis.fetch>(receiver.deps.fetch);
    for (let i = 0; i < 3; i += 1) {
      fetch.mockResolvedValueOnce(new Response(null, { status: 502 }));
    }
    const context = { ...receiver, deps: { ...receiver.deps, fetch } };
    for (const time of [0, 30_000, 90_000, 210_000]) {
      vi.setSystemTime(time);
      await replayAttribution(context);
    }
    expect(post).toHaveBeenCalledOnce();
    expect((await run.record(id))?.delivery?.acknowledged).toBe(true);
  });

  it("reuses unchanged retained records across sweeps and refreshes an atomic replacement", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    await replayAttribution(run.context);
    await replayAttribution(run.context);
    const retainedPath = join(
      directory,
      "attribution",
      attributionHash([identity.organizationId, identity.userId, targetId]),
      `${attributionHash(id)}.json`
    );
    vi.mocked(readFile).mockClear();
    await replayAttribution(run.context);
    expect(
      vi.mocked(readFile).mock.calls.filter(([file]) => file === retainedPath)
    ).toHaveLength(0);

    const retained = await run.record(id);
    expect(retained).toBeDefined();
    await writeFile(`${retainedPath}.new`, JSON.stringify(retained));
    await rename(`${retainedPath}.new`, retainedPath);
    vi.mocked(readFile).mockClear();
    await replayAttribution(run.context);
    expect(
      vi.mocked(readFile).mock.calls.filter(([file]) => file === retainedPath)
    ).toHaveLength(1);
  });

  it("bounds negotiation attempts when a target has no attribution endpoint", async () => {
    const path = join(directory, "rollout-main-session.jsonl");
    await writeFile(path, transcript(id));
    vi.mocked(listAllRolloutFiles).mockReturnValue([path]);
    const run = createRun();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(null, { status: 404 }))
      );
    const context = {
      ...run.context,
      deps: {
        ...run.context.deps,
        fetch,
        serverSupportsAttribution: () => true,
      },
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const time of [0, 30_000, 90_000, 210_000, 510_000, 810_000]) {
      vi.setSystemTime(time);
      await replayAttribution(context);
    }
    expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "GET",
      "GET",
    ]);
    expect((await run.record(id))?.delivery).toBeUndefined();
    expect(context.reportStatus).toHaveBeenCalledWith(
      "Attribution upload negotiation was unavailable"
    );
  });
});

function capableReceiver(
  context: AttributionReplayContext,
  generation: () => number,
  post: (offer: ReturnType<typeof offerIdentity.parse>) => Response | undefined,
  maxBytes = 4096
): AttributionReplayContext {
  const fetch = vi.fn<typeof globalThis.fetch>((_url, request) => {
    if (request?.method === "GET") {
      return Promise.resolve(
        Response.json({
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          maxPlainBytes: maxBytes,
          maxEncodedBytes: maxBytes,
          resets: [{ sessionId: id, generation: generation() }],
        })
      );
    }
    const body: unknown = JSON.parse(String(request?.body));
    const offer = offerIdentity.strip().parse(body);
    return Promise.resolve(
      post(offer) ??
        Response.json({
          ...offer,
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.Accepted,
        })
    );
  });
  return {
    ...context,
    deps: { ...context.deps, fetch, serverSupportsAttribution: () => true },
  };
}

function createRun(ids = [id]) {
  const source = new FakeSyncSource(
    ids.map((sessionId) => makeSyncedSession(sessionId, timestamp))
  );
  const context: AttributionReplayContext = {
    deps: {
      dataDir: directory,
      getApiOrigin: () => "http://unit.test",
      getAccessToken: () => Promise.resolve("fixture-token"),
      getIdentity: () => identity,
      getSource: () => source,
      getTarget: () => targetId,
      maySync: () => true,
      getConsent: () => DataSyncLevel.Metadata,
      serverSupportsAttribution: () => false,
    },
    identity,
    targetId,
    source,
    state: {},
    signal: new AbortController().signal,
    stillCurrent: () => true,
    reportStatus: vi.fn(),
    reportRevisionAdoption: vi.fn(),
  };
  const store = createAttributionStore(directory, [
    identity.organizationId,
    identity.userId,
    targetId,
  ]);
  return {
    context,
    source,
    store,
    async record(sessionId: string) {
      return (await store.records(context.reportStatus)).get(sessionId);
    },
  };
}

function transcript(sessionId: string, parent?: string): string {
  const source = parent
    ? { subagent: { thread_spawn: { parent_thread_id: parent } } }
    : undefined;
  return [
    JSON.stringify({
      type: "session_meta",
      timestamp,
      payload: { id: sessionId, source },
    }),
    JSON.stringify({
      type: "turn_context",
      timestamp,
      payload: { model: "test-model" },
    }),
    measuredLine("request-1", 3).trimEnd(),
    "",
  ].join("\n");
}

function measuredLine(id: string, output: number) {
  return `${JSON.stringify({
    type: "token_usage_record",
    timestamp,
    payload: {
      response_id: id,
      usage: { input_tokens: 12, output_tokens: output },
    },
  })}\n`;
}

function editTranscript(sessionId: string, cwd: string): string {
  const file = `${cwd}/display.ts`;
  const content = [
    { type: "user", message: { content: "Keep going on the display." } },
    {
      type: "assistant",
      message: {
        id: "edit-message",
        model: "test-model",
        usage: { input_tokens: 12, output_tokens: 3 },
        content: [
          {
            type: "tool_use",
            id: "edit-call",
            name: "Edit",
            input: { file_path: file, old_string: "a", new_string: "b" },
          },
        ],
      },
    },
    {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "edit-call",
            content: `The file ${file} has been updated.`,
          },
        ],
      },
    },
  ];
  return content
    .map((row, index) =>
      JSON.stringify({
        ...row,
        cwd,
        sessionId,
        timestamp: new Date(Date.parse(timestamp) + index * 1000).toISOString(),
        uuid: `${sessionId}-${index}`,
        parentUuid: index ? `${sessionId}-${index - 1}` : null,
      })
    )
    .join("\n");
}

function pushTranscript(sessionId: string, workdir: string): string {
  const later = "2026-12-05T16:00:00.000Z";
  return [
    { type: "session_meta", payload: { id: sessionId, cwd: workdir } },
    { type: "turn_context", payload: { model: "test-model" } },
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        call_id: "push-call",
        arguments: JSON.stringify({
          cmd: "git push origin feature/caption",
          workdir,
        }),
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "push-call",
        output:
          "To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  feature/caption -> feature/caption",
      },
    },
    {
      type: "token_usage_record",
      payload: {
        response_id: "pushed",
        usage: { input_tokens: 12, output_tokens: 3 },
      },
    },
  ]
    .map((row) => JSON.stringify({ ...row, timestamp: later }))
    .join("\n");
}
