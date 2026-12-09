import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import type { TokenTrendPoint } from "@repo/api/src/types/agent-component-analytics";
import type { AgentComponentInvocationReadRow } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentSessionListItem,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type { TraceComment } from "@repo/api/src/types/comment";
import type { Document } from "@repo/api/src/types/document";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import { ApiAdapterProvider } from "../provider";
import { useApiClient } from "../use-api-client";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const TEST_ORIGIN = "https://api.test";
const ISO = "2026-08-10T12:34:56.000Z";

beforeEach(() => {
  fetchMock.mockReset();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("useApiClient date revival (ISS-5771)", () => {
  it("leaves a contract-`string` timestamp as a string (invokedAt)", async () => {
    const row = await getData<AgentComponentInvocationReadRow>({
      invokedAt: ISO,
      capturedAt: ISO,
      sourceModifiedAt: ISO,
    });

    expect(typeof row.invokedAt).toBe("string");
    expect(row.invokedAt).toBe(ISO);
    expect(typeof row.capturedAt).toBe("string");
    expect(typeof row.sourceModifiedAt).toBe("string");
  });

  it("keeps the string-only comparator that crashed the invocation list working", async () => {
    const page = await getData<{ items: AgentComponentInvocationReadRow[] }>({
      items: [{ invokedAt: ISO }, { invokedAt: "2026-08-09T00:00:00.000Z" }],
    });

    expect(() =>
      page.items
        .slice()
        .sort((left, right) =>
          (right.invokedAt ?? "").localeCompare(left.invokedAt ?? "")
        )
    ).not.toThrow();
  });

  it("leaves a response-`string` timestamp alone even when a NON-response type names it `Date`", async () => {
    const point = await getData<TokenTrendPoint>({
      sessionStartedAt: ISO,
      model: "claude-opus-4-5",
    });

    expect(typeof point.sessionStartedAt).toBe("string");
    expect(point.sessionStartedAt.slice(0, 10)).toBe("2026-08-10");
  });

  it("leaves the Branch sync timestamps as strings, since no served contract declares them Date", async () => {
    const branch = await getData<{
      fileCacheUpdatedAt: string | null;
      headShaObservedAt: string | null;
      lastSyncCompletedAt: string | null;
      lastSyncStartedAt: string | null;
    }>({
      fileCacheUpdatedAt: ISO,
      headShaObservedAt: ISO,
      lastSyncCompletedAt: ISO,
      lastSyncStartedAt: ISO,
    });

    expect(typeof branch.headShaObservedAt).toBe("string");
    expect(typeof branch.fileCacheUpdatedAt).toBe("string");
    expect(typeof branch.lastSyncStartedAt).toBe("string");
    expect(typeof branch.lastSyncCompletedAt).toBe("string");
  });

  it("keeps reviving a response-`Date` field that merely resembles a rejected one", async () => {
    const payload = await getData<
      AgentSessionListItem & { sessionStartedAt: string }
    >({
      sessionStartedAt: ISO,
      startedAt: ISO,
    });

    expect(payload.startedAt).toBeInstanceOf(Date);
    expect(typeof payload.sessionStartedAt).toBe("string");
  });

  it("still revives a contract-`Date` timestamp as a Date (createdAt/updatedAt)", async () => {
    const doc = await getData<Document>({
      createdAt: ISO,
      updatedAt: ISO,
    });

    expect(doc.createdAt).toBeInstanceOf(Date);
    expect(doc.updatedAt).toBeInstanceOf(Date);
    expect(doc.createdAt.toISOString()).toBe(ISO);
  });

  it("never converts user-authored free text that happens to look like a timestamp", async () => {
    const record = await getData<Record<string, unknown>>({
      title: ISO,
      name: ISO,
      content: ISO,
      branchName: ISO,
      message: ISO,
      summary: ISO,
      description: ISO,
    });

    for (const key of Object.keys(record)) {
      expect(typeof record[key], `${key} must stay a string`).toBe("string");
    }
  });

  it("degrades gracefully on a version-skewed payload carrying unknown keys", async () => {
    const record = await getData<Record<string, unknown>>({
      someFieldThisBundleHasNeverHeardOf: ISO,
      createdAt: ISO,
    });

    expect(typeof record.someFieldThisBundleHasNeverHeardOf).toBe("string");
    expect(record.createdAt).toBeInstanceOf(Date);
  });

  it("leaves a null value on a `Date`-declared key as null", async () => {
    const record = await getData<Record<string, unknown>>({
      deletedAt: null,
      createdAt: ISO,
    });

    expect(record.deletedAt).toBeNull();
    expect(record.createdAt).toBeInstanceOf(Date);
  });

  it("revives declared `Date` fields nested inside arrays and objects", async () => {
    const record = await getData<{
      nested: { createdAt: unknown; invokedAt: unknown }[];
    }>({
      nested: [{ createdAt: ISO, invokedAt: ISO }],
    });

    expect(record.nested[0].createdAt).toBeInstanceOf(Date);
    expect(typeof record.nested[0].invokedAt).toBe("string");
  });
});

describe("useApiClient endpoint-scoped date revival (ISS-6208)", () => {
  it("leaves `ComponentVersion.createdAt` the string its contract declares", async () => {
    const detail = await getDataFrom<{ versions: ComponentVersion[] }>(
      "/agent-components/my-agent",
      { versions: [{ createdAt: ISO, hash: "abc", isCurrent: true }] }
    );

    expect(typeof detail.versions[0].createdAt).toBe("string");
    expect(detail.versions[0].createdAt).toBe(ISO);
  });

  it("leaves `SyncedAgentSessionEvent.createdAt` the string its contract declares", async () => {
    const detail = await getDataFrom<{ events: SyncedAgentSessionEvent[] }>(
      "/agent-sessions/019ff928-8c53?include=events",
      {
        events: [
          { createdAt: ISO, eventType: "tool_use", externalEventId: "e1" },
        ],
      }
    );

    expect(typeof detail.events[0].createdAt).toBe("string");
    expect(detail.events[0].createdAt.slice(0, 10)).toBe("2026-08-10");
  });

  it("still revives `createdAt` on an endpoint whose payload declares it a `Date`", async () => {
    const doc = await getDataFrom<Document>("/documents/abc123", {
      createdAt: ISO,
      updatedAt: ISO,
    });

    expect(doc.createdAt).toBeInstanceOf(Date);
    expect(doc.updatedAt).toBeInstanceOf(Date);
  });

  it("suppresses only the listed keys, in the same body", async () => {
    const detail = await getDataFrom<Record<string, unknown>>(
      "/agent-components/my-agent",
      { createdAt: ISO, startedAt: ISO }
    );

    expect(typeof detail.createdAt).toBe("string");
    expect(detail.startedAt).toBeInstanceOf(Date);
  });

  it("leaves the session trace-comment timestamps the strings their contract declares", async () => {
    const comments = await getDataFrom<TraceComment[]>(
      "/agent-sessions/019ff928-8c53/trace-comments",
      [{ createdAt: ISO, updatedAt: ISO, editedAt: ISO, resolvedAt: ISO }]
    );

    expect(traceCommentTimestampTypes(comments[0])).toEqual([
      "string",
      "string",
      "string",
      "string",
    ]);
    expect(comments[0].createdAt).toBe(ISO);
  });

  it("leaves the branch trace-comment timestamps the strings their contract declares", async () => {
    const comments = await getDataFrom<TraceComment[]>(
      "/branches/019ff928-8c53/trace-comments",
      [{ createdAt: ISO, updatedAt: ISO, editedAt: ISO, resolvedAt: ISO }]
    );

    expect(traceCommentTimestampTypes(comments[0])).toEqual([
      "string",
      "string",
      "string",
      "string",
    ]);
    expect(comments[0].createdAt).toBe(ISO);
  });

  it("covers the nested trace-comment routes the same factories install", async () => {
    const reply = await getDataFrom<TraceComment>(
      "/agent-sessions/019ff928-8c53/trace-comments/c-1/replies",
      { createdAt: ISO, updatedAt: ISO, editedAt: null, resolvedAt: null }
    );
    const edited = await getDataFrom<TraceComment>(
      "/branches/019ff928-8c53/trace-comments/c-1",
      { createdAt: ISO, updatedAt: ISO, editedAt: ISO, resolvedAt: null }
    );

    expect(typeof reply.createdAt).toBe("string");
    expect(reply.editedAt).toBeNull();
    expect(typeof edited.editedAt).toBe("string");
    expect(typeof edited.updatedAt).toBe("string");
  });

  it("keeps reviving on a path the suppression table does not describe", async () => {
    const record = await getDataFrom<Record<string, unknown>>(
      "/api/gateway/whatever",
      { createdAt: ISO }
    );

    expect(record.createdAt).toBeInstanceOf(Date);
  });
});

function traceCommentTimestampTypes(comment: TraceComment): string[] {
  return [
    typeof comment.createdAt,
    typeof comment.updatedAt,
    typeof comment.editedAt,
    typeof comment.resolvedAt,
  ];
}

async function getData<T>(data: unknown): Promise<T> {
  return await getDataFrom<T>("/things", data);
}

async function getDataFrom<T>(path: string, data: unknown): Promise<T> {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ success: true, data }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
  const { result } = renderHook(() => useApiClient(), { wrapper });
  let parsed: T | undefined;
  await act(async () => {
    parsed = await result.current.get<T>(path);
  });
  return parsed as T;
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
      <ApiAdapterProvider adapter={{ resolveApiOrigin: () => TEST_ORIGIN }}>
        {children}
      </ApiAdapterProvider>
    </AuthAdapterProvider>
  );
}
