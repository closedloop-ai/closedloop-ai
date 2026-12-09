import type {
  TranscriptAccessResponse,
  TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import {
  type TranscriptBytesTransport,
  TranscriptBytesTransportProvider,
} from "../../data-source/transcript-bytes-transport";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import { TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS } from "../../lib/transcript-access-freshness";
import { agentSessionKeys } from "../agent-session-keys";
import {
  TRANSCRIPT_AUTO_LOAD_MAX_BYTES,
  useSessionTranscript,
  useTranscriptAccess,
} from "../use-session-transcript";

const SESSION_ID = "session-1";
const SIGNED_URL = "https://s3.invalid/session-1/main.jsonl";
const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/home/me/project",
  message: { role: "user", content: "hello" },
});
const ASSISTANT_LINE = JSON.stringify({
  type: "assistant",
  timestamp: "2026-07-09T12:00:01.000Z",
  message: {
    role: "assistant",
    model: "claude-opus-4",
    content: [{ type: "text", text: "hi there" }],
    usage: { input_tokens: 10, output_tokens: 5 },
  },
});
const TRANSCRIPT_BODY = `${USER_LINE}\n${ASSISTANT_LINE}\n`;

function mainDescriptor(
  overrides: Partial<TranscriptFileDescriptor> = {}
): TranscriptFileDescriptor {
  return {
    fileKey: "main",
    availability: "available",
    url: SIGNED_URL,
    byteSize: TRANSCRIPT_BODY.length,
    rawSha256: "a".repeat(64),
    uploadedAt: "2026-07-09T12:05:00.000Z",
    lastObservedAt: "2026-07-09T12:05:00.000Z",
    permanentFailureReason: null,
    ...overrides,
  };
}

function accessResponse(
  file: TranscriptFileDescriptor
): TranscriptAccessResponse {
  return { sessionId: SESSION_ID, files: [file] };
}

const LOCAL_APP_URL = `app://renderer/transcripts/${"c".repeat(64)}.jsonl`;

function localFallbackTransport(
  body = TRANSCRIPT_BODY
): TranscriptBytesTransport {
  return {
    supportsLocalFallback: true,
    resolveFetchUrl: () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((url: string | URL | Request) =>
          String(url) === LOCAL_APP_URL
            ? Promise.resolve(new Response(body, { status: 200 }))
            : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
        )
      );
      return Promise.resolve({
        kind: "ready" as const,
        url: LOCAL_APP_URL,
        source: "local" as const,
      });
    },
  };
}

function renderTranscriptHook(input: {
  routes: FixtureRoute[];
  harness?: string;
  enabled?: boolean;
  externalSessionId?: string;
  transport?: TranscriptBytesTransport;
  enabledFlags?: readonly string[];
}) {
  const wrapper = ({ children }: { children: ReactNode }) => {
    const inner = input.transport ? (
      <TranscriptBytesTransportProvider transport={input.transport}>
        {children}
      </TranscriptBytesTransportProvider>
    ) : (
      children
    );
    return (
      <AppCoreStoryProviders
        apiRoutes={input.routes}
        enabledFlags={input.enabledFlags}
      >
        {inner}
      </AppCoreStoryProviders>
    );
  };
  return renderHook(
    () =>
      useSessionTranscript(SESSION_ID, {
        harness: input.harness ?? "claude",
        enabled: input.enabled,
        externalSessionId: input.externalSessionId,
      }),
    { wrapper }
  );
}

function stubTranscriptBytes(body = TRANSCRIPT_BODY): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL | Request) => {
      if (String(url) === SIGNED_URL) {
        return Promise.resolve(new Response(body, { status: 200 }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${String(url)}`));
    })
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSessionTranscript", () => {
  it("keys the parsed transcript by session/file/sha", () => {
    expect(
      agentSessionKeys.transcriptFile(SESSION_ID, "main", "sha-1")
    ).toEqual([
      "agent-sessions",
      "transcript",
      "file",
      SESSION_ID,
      "main",
      "sha-1",
    ]);
  });

  it("fetches descriptors, fetches the signed URL, and parses the session", async () => {
    stubTranscriptBytes();
    const descriptorRequests: string[] = [];
    const { result } = renderTranscriptHook({
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: ({ pathname }) => {
            descriptorRequests.push(pathname);
            return accessResponse(mainDescriptor());
          },
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.session?.messages.map((m) => m.role)).toEqual([
      "human",
      "assistant",
    ]);
    expect(result.current.availability).toBe("available");
    expect(result.current.isReadable).toBe(true);
    expect(result.current.isParsing).toBe(false);
    expect(
      (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
    ).toHaveLength(1);
  });

  it("saves the resolved local copy with its original session and file selection", async () => {
    const saveTranscript = vi.fn().mockResolvedValue(undefined);
    const { result } = renderTranscriptHook({
      externalSessionId: "local-session-1",
      transport: { ...localFallbackTransport(), saveTranscript },
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () => accessResponse(mainDescriptor()),
        },
      ],
    });
    await waitFor(() => expect(result.current.saveTranscript).toBeDefined());
    await result.current.saveTranscript?.();
    expect(saveTranscript).toHaveBeenCalledExactlyOnceWith(
      {
        kind: "ready",
        source: "local",
        url: LOCAL_APP_URL,
        filename: "transcript.jsonl",
      },
      {
        sessionId: SESSION_ID,
        externalSessionId: "local-session-1",
        fileKey: MAIN_TRANSCRIPT_FILE_KEY,
      }
    );
  });

  it("transparently re-prepares and re-fetches on a cache-miss 404 (FEA-3624)", async () => {
    const STALE_URL = `app://renderer/transcripts/${"d".repeat(64)}.jsonl`;
    const FRESH_URL = `app://renderer/transcripts/${"e".repeat(64)}.jsonl`;
    let prepareCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) => {
        const target = String(url);
        if (target === STALE_URL) {
          return Promise.resolve(new Response("", { status: 404 }));
        }
        if (target === FRESH_URL) {
          return Promise.resolve(
            new Response(TRANSCRIPT_BODY, { status: 200 })
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${target}`));
      })
    );
    const reprepareTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () => {
        prepareCalls += 1;
        return Promise.resolve({
          kind: "ready" as const,
          url: prepareCalls === 1 ? STALE_URL : FRESH_URL,
          source: "cloud" as const,
        });
      },
    };
    const { result } = renderTranscriptHook({
      transport: reprepareTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () => accessResponse(mainDescriptor()),
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.error).toBeNull();
    expect(result.current.session?.messages.map((m) => m.role)).toEqual([
      "human",
      "assistant",
    ]);
    expect(prepareCalls).toBe(2);
  });

  it("reports the re-resolved source after a cache-miss retry (FEA-3624)", async () => {
    const STALE_URL = `app://renderer/transcripts/${"1".repeat(64)}.jsonl`;
    const FRESH_URL = `app://renderer/transcripts/${"2".repeat(64)}.jsonl`;
    let prepareCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) => {
        const target = String(url);
        if (target === STALE_URL) {
          return Promise.resolve(new Response("", { status: 404 }));
        }
        if (target === FRESH_URL) {
          return Promise.resolve(
            new Response(TRANSCRIPT_BODY, { status: 200 })
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${target}`));
      })
    );
    const flippingSourceTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () => {
        prepareCalls += 1;
        return Promise.resolve(
          prepareCalls === 1
            ? {
                kind: "ready" as const,
                url: STALE_URL,
                source: "cloud" as const,
              }
            : {
                kind: "ready" as const,
                url: FRESH_URL,
                source: "local" as const,
              }
        );
      },
    };
    const { result } = renderTranscriptHook({
      transport: flippingSourceTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () => accessResponse(mainDescriptor()),
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.transcriptSource).toBe("local");
    expect(prepareCalls).toBe(2);
  });

  it("surfaces an oversized re-resolve on the cache-miss retry instead of the stale 404 (FEA-3624)", async () => {
    const OVER_BYTES = TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1;
    const STALE_URL = `app://renderer/transcripts/${"3".repeat(64)}.jsonl`;
    let prepareCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) =>
        String(url) === STALE_URL
          ? Promise.resolve(new Response("", { status: 404 }))
          : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
      )
    );
    const growsOversizedTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () => {
        prepareCalls += 1;
        return Promise.resolve(
          prepareCalls === 1
            ? {
                kind: "ready" as const,
                url: STALE_URL,
                source: "local" as const,
              }
            : {
                kind: "oversized" as const,
                byteSize: OVER_BYTES,
                source: "local" as const,
              }
        );
      },
    };
    const { result } = renderTranscriptHook({
      transport: growsOversizedTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    expect(result.current.byteSize).toBe(OVER_BYTES);
    expect(result.current.error).toBeNull();
    expect(result.current.session).toBeUndefined();
    expect(prepareCalls).toBe(2);
  });

  it("surfaces a non-404 fetch failure without re-preparing (FEA-3624)", async () => {
    const ERR_URL = `app://renderer/transcripts/${"f".repeat(64)}.jsonl`;
    let prepareCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) =>
        String(url) === ERR_URL
          ? Promise.resolve(new Response("", { status: 403 }))
          : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
      )
    );
    const failingTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () => {
        prepareCalls += 1;
        return Promise.resolve({
          kind: "ready" as const,
          url: ERR_URL,
          source: "cloud" as const,
        });
      },
    };
    const { result } = renderTranscriptHook({
      transport: failingTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () => accessResponse(mainDescriptor()),
        },
      ],
    });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.errorKind).toBe("fetch");
    expect(result.current.session).toBeUndefined();
    expect(prepareCalls).toBe(1);
  });

  it("does not auto-fetch an oversized transcript until explicitly loaded", async () => {
    stubTranscriptBytes();
    const { result } = renderTranscriptHook({
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({ byteSize: TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1 })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    expect(result.current.session).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    act(() => {
      result.current.loadFullTranscript();
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("resets the oversized load gate when the file key changes", async () => {
    stubTranscriptBytes();
    const oversized = { byteSize: TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1 };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: `/agent-sessions/${SESSION_ID}/transcript`,
            respond: () => ({
              sessionId: SESSION_ID,
              files: [
                mainDescriptor(oversized),
                mainDescriptor({ ...oversized, fileKey: "subagent:a1" }),
              ],
            }),
          },
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const { result, rerender } = renderHook(
      ({ fileKey }: { fileKey: string }) =>
        useSessionTranscript(SESSION_ID, { harness: "claude", fileKey }),
      { wrapper, initialProps: { fileKey: "main" } }
    );

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    act(() => {
      result.current.loadFullTranscript();
    });
    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    rerender({ fileKey: "subagent:a1" });
    await waitFor(() =>
      expect(result.current.isDeferredLoadRequested).toBe(false)
    );
    await waitFor(() => expect(result.current.isOversized).toBe(true));
    expect(result.current.isDeferredLoadRequested).toBe(false);
    expect(result.current.session).toBeUndefined();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("skips parsing and flags an unsupported harness", async () => {
    stubTranscriptBytes();
    const { result } = renderTranscriptHook({
      harness: "cursor",
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () => accessResponse(mainDescriptor()),
        },
      ],
    });

    await waitFor(() => expect(result.current.availability).toBe("available"));
    expect(result.current.isUnsupportedHarness).toBe(true);
    expect(result.current.session).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("does not fetch the URL when the main file is not readable (upload pending)", async () => {
    stubTranscriptBytes();
    const { result } = renderTranscriptHook({
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() =>
      expect(result.current.availability).toBe("uploadPending")
    );
    expect(result.current.isReadable).toBe(false);
    expect(result.current.session).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("desktop treats the file as readable and parses the local copy when the cloud descriptor is not readable", async () => {
    const { result } = renderTranscriptHook({
      transport: localFallbackTransport(),
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.isReadable).toBe(true);
    expect(result.current.transcriptSource).toBe("local");
    expect(result.current.session?.messages.map((m) => m.role)).toEqual([
      "human",
      "assistant",
    ]);
  });

  it("forwards the harness externalSessionId to the byte transport (local-fallback key)", async () => {
    const seen: Array<string | undefined> = [];
    const capturingTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: (args) => {
        seen.push(args.externalSessionId);
        vi.stubGlobal(
          "fetch",
          vi.fn((url: string | URL | Request) =>
            String(url) === LOCAL_APP_URL
              ? Promise.resolve(new Response(TRANSCRIPT_BODY, { status: 200 }))
              : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
          )
        );
        return Promise.resolve({
          kind: "ready" as const,
          url: LOCAL_APP_URL,
          source: "local" as const,
        });
      },
    };
    const { result } = renderTranscriptHook({
      transport: capturingTransport,
      externalSessionId: "ext-harness-1",
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(seen).toContain("ext-harness-1");
    expect(seen).not.toContain(SESSION_ID);
  });

  it("gates an oversized LOCAL fallback file behind the load action, then parses on opt-in", async () => {
    const OVER_BYTES = TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1;
    const gatedTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: ({ allowOversized }) => {
        if (!allowOversized) {
          return Promise.resolve({
            kind: "oversized" as const,
            byteSize: OVER_BYTES,
            source: "local" as const,
          });
        }
        vi.stubGlobal(
          "fetch",
          vi.fn((url: string | URL | Request) =>
            String(url) === LOCAL_APP_URL
              ? Promise.resolve(new Response(TRANSCRIPT_BODY, { status: 200 }))
              : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
          )
        );
        return Promise.resolve({
          kind: "ready" as const,
          url: LOCAL_APP_URL,
          source: "local" as const,
        });
      },
    };
    const { result } = renderTranscriptHook({
      transport: gatedTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    expect(result.current.byteSize).toBe(OVER_BYTES);
    expect(result.current.session).toBeUndefined();
    expect(result.current.error).toBeNull();

    act(() => result.current.loadFullTranscript());
    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.transcriptSource).toBe("local");
    expect(result.current.session?.messages.map((m) => m.role)).toEqual([
      "human",
      "assistant",
    ]);
  });

  it("re-parses the current on-disk copy for a LOCAL read (no archive sha pins it)", async () => {
    let body = TRANSCRIPT_BODY;
    const mutableLocalTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () => {
        vi.stubGlobal(
          "fetch",
          vi.fn((url: string | URL | Request) =>
            String(url) === LOCAL_APP_URL
              ? Promise.resolve(new Response(body, { status: 200 }))
              : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
          )
        );
        return Promise.resolve({
          kind: "ready" as const,
          url: LOCAL_APP_URL,
          source: "local" as const,
        });
      },
    };
    const { result } = renderTranscriptHook({
      transport: mutableLocalTransport,
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({
                availability: "uploadPending",
                url: null,
                byteSize: null,
                rawSha256: null,
                uploadedAt: null,
              })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.session?.messages).toHaveLength(2);

    body = `${TRANSCRIPT_BODY}${JSON.stringify({
      type: "user",
      timestamp: "2026-07-09T12:01:00.000Z",
      cwd: "/home/me/project",
      message: { role: "user", content: "second prompt" },
    })}\n`;
    act(() => result.current.retry());

    await waitFor(() =>
      expect(result.current.session?.messages).toHaveLength(3)
    );
  });

  it("reports download progress for a deferred oversized load when the flag is on", async () => {
    stubTranscriptBytes();
    const total = new TextEncoder().encode(TRANSCRIPT_BODY).length;
    const { result } = renderTranscriptHook({
      enabledFlags: [],
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({ byteSize: TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1 })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    expect(result.current.isDownloadProgressEnabled).toBe(true);
    expect(result.current.downloadProgress).toBeNull();

    act(() => result.current.loadFullTranscript());

    await waitFor(() => expect(result.current.session).toBeTruthy());
    expect(result.current.downloadProgress).toEqual({ loaded: total, total });
  });

  it("cancelLoad aborts the in-flight download and returns to the oversized gate", async () => {
    const bytes = new TextEncoder().encode(TRANSCRIPT_BODY);
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        c.enqueue(bytes.slice(0, Math.floor(bytes.length / 2)));
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) =>
        String(url) === SIGNED_URL
          ? Promise.resolve(
              new Response(stream, {
                status: 200,
                headers: { "Content-Length": String(bytes.length) },
              })
            )
          : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
      )
    );

    const { result } = renderTranscriptHook({
      enabledFlags: [],
      routes: [
        {
          method: "GET",
          path: `/agent-sessions/${SESSION_ID}/transcript`,
          respond: () =>
            accessResponse(
              mainDescriptor({ byteSize: TRANSCRIPT_AUTO_LOAD_MAX_BYTES + 1 })
            ),
        },
      ],
    });

    await waitFor(() => expect(result.current.isOversized).toBe(true));
    act(() => result.current.loadFullTranscript());
    await waitFor(() =>
      expect(result.current.downloadProgress?.loaded).toBeGreaterThan(0)
    );
    expect(result.current.session).toBeUndefined();

    act(() => result.current.cancelLoad());

    await waitFor(() =>
      expect(result.current.isDeferredLoadRequested).toBe(false)
    );
    expect(result.current.isOversized).toBe(true);
    expect(result.current.downloadProgress).toBeNull();
    expect(result.current.session).toBeUndefined();
    controller?.close();
  });
});

describe("useTranscriptAccess pending re-poll (FEA-3481 G5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function settle() {
    for (let i = 0; i < 8; i += 1) {
      await advance(1);
    }
  }

  function renderAccessHook(
    respond: () => TranscriptAccessResponse,
    options?: { refetchWhileHidden?: boolean }
  ) {
    const requests: string[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: `/agent-sessions/${SESSION_ID}/transcript`,
            respond: ({ pathname }) => {
              requests.push(pathname);
              return respond();
            },
          },
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const view = renderHook(() => useTranscriptAccess(SESSION_ID, options), {
      wrapper,
    });
    return { ...view, requestCount: () => requests.length };
  }

  const pendingResponse = () =>
    accessResponse(
      mainDescriptor({
        availability: "uploadPending",
        url: null,
        byteSize: null,
        rawSha256: null,
        uploadedAt: null,
      })
    );

  async function captureBackgroundFlag(refetchWhileHidden?: boolean) {
    let client: ReturnType<typeof useQueryClient> | undefined;
    function ClientProbe() {
      client = useQueryClient();
      return null;
    }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: `/agent-sessions/${SESSION_ID}/transcript`,
            respond: pendingResponse,
          },
        ]}
      >
        <ClientProbe />
        {children}
      </AppCoreStoryProviders>
    );
    renderHook(() => useTranscriptAccess(SESSION_ID, { refetchWhileHidden }), {
      wrapper,
    });
    await settle();
    const query = client?.getQueryCache().find({
      queryKey: agentSessionKeys.transcriptAccess(
        SESSION_ID,
        MAIN_TRANSCRIPT_FILE_KEY
      ),
    });
    return query?.observers[0]?.options.refetchIntervalInBackground;
  }

  it("re-polls the descriptor while a file is uploadPending", async () => {
    const view = renderAccessHook(() =>
      accessResponse(
        mainDescriptor({
          availability: "uploadPending",
          url: null,
          byteSize: null,
          rawSha256: null,
          uploadedAt: null,
        })
      )
    );

    await settle();
    expect(view.result.current.data?.files[0]?.availability).toBe(
      "uploadPending"
    );
    const afterLoad = view.requestCount();

    await advance(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS);
    await settle();
    expect(view.requestCount()).toBe(afterLoad + 1);

    await advance(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS);
    await settle();
    expect(view.requestCount()).toBe(afterLoad + 2);
  });

  it("stops re-polling once the upload resolves to available", async () => {
    let availability = "uploadPending";
    const view = renderAccessHook(() =>
      accessResponse(
        availability === "uploadPending"
          ? mainDescriptor({
              availability: "uploadPending",
              url: null,
              byteSize: null,
              rawSha256: null,
              uploadedAt: null,
            })
          : mainDescriptor()
      )
    );

    await settle();
    expect(view.result.current.data?.files[0]?.availability).toBe(
      "uploadPending"
    );

    availability = "available";
    await advance(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS);
    await settle();
    expect(view.result.current.data?.files[0]?.availability).toBe("available");
    const afterResolve = view.requestCount();

    await advance(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS * 3);
    await settle();
    expect(view.requestCount()).toBe(afterResolve);
  });

  it("does not re-poll a terminal availability (available never spins)", async () => {
    const view = renderAccessHook(() => accessResponse(mainDescriptor()));

    await settle();
    expect(view.result.current.data?.files[0]?.availability).toBe("available");
    const afterLoad = view.requestCount();

    await advance(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS * 3);
    await settle();
    expect(view.requestCount()).toBe(afterLoad);
  });

  it("web default does NOT force background polling (refetchIntervalInBackground false)", async () => {
    expect(await captureBackgroundFlag(undefined)).toBe(false);
  });

  it("desktop (refetchWhileHidden) keeps polling in the background", async () => {
    expect(await captureBackgroundFlag(true)).toBe(true);
  });
});
