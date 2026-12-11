import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  type UndoCommandContext,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { UNDO_KEYBINDINGS_FLAG_KEY } from "@repo/api/src/types/undo-keybindings-flag";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  type QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryNavigation } from "../../../../navigation/memory-adapter";
import { agentSessionKeys } from "../../../agents/hooks/agent-session-keys";
import { branchRowQueryKeys } from "../../../branches/hooks/branch-query-keys";
import { artifactFavoriteKeys } from "../../../documents/hooks/artifact-favorite-keys";
import { documentKeys } from "../../../documents/hooks/document-keys";
import {
  artifactActivityFeedKeys,
  artifactActivityFeedPath,
} from "../../../documents/hooks/use-artifact-activity-feed";
import { artifactLinkKeys } from "../../../documents/hooks/use-artifact-links";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { createTestQueryClient } from "../../../shared/test-utils";
import { tagKeys } from "../../../tags/hooks/use-tags";
import { UndoKeybindingLayer } from "../../components/undo-keybinding-layer";
import { UndoRequestStatus, type UndoStackEntry } from "../../lib/undo-stack";
import {
  type UndoStackController,
  UndoStackProvider,
  useUndoStackOptional,
} from "../use-undo-stack";

const apiClient = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ items: [], nextCursor: null })),
  post: vi.fn(() => Promise.resolve({})),
  put: vi.fn(() => Promise.resolve({})),
  delete: vi.fn(() => Promise.resolve({})),
}));

vi.mock("../../../shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => apiClient,
}));

const SESSIONS_SCOPE = "/sessions";
const OTHER_SCOPE = "/documents/prd-1";
const ARTIFACT_ID = "artifact-1";

function statusEntry(scopeKey: string): UndoStackEntry {
  const context: UndoCommandContext = {
    entity: { type: UndoEntityType.Artifact, ids: [ARTIFACT_ID] },
    priorValue: { [ARTIFACT_ID]: DocumentStatus.Draft },
    newValue: { [ARTIFACT_ID]: DocumentStatus.Approved },
  };
  return {
    id: "entry-1",
    kind: UndoMutationKind.ArtifactStatusChange,
    scopeKey,
    label: "Change status",
    context,
  };
}

let pushEntry: ((entry: UndoStackEntry) => void) | null = null;
let stackController: UndoStackController | null = null;

function StackHandle() {
  const stack = useUndoStackOptional();
  pushEntry = stack ? stack.push : null;
  stackController = stack;
  return null;
}

function mount({
  flagOn,
  path = SESSIONS_SCOPE,
  queryClient,
  extraQueryClients,
}: {
  flagOn: boolean;
  path?: string;
  queryClient?: QueryClient;
  extraQueryClients?: readonly QueryClient[];
}) {
  const navigation = createMemoryNavigation({ initialPath: path });
  const adapter = createStaticFeatureFlagAdapter({
    enabledFlags: flagOn ? [UNDO_KEYBINDINGS_FLAG_KEY] : [],
  });
  const tree: ReactNode = (
    <NavigationProvider adapter={navigation.adapter}>
      <FeatureFlagAdapterProvider adapter={adapter}>
        <UndoStackProvider>
          <StackHandle />
          <UndoKeybindingLayer extraQueryClients={extraQueryClients} />
          <button id="plain" type="button">
            plain
          </button>
          <input id="field" type="text" />
        </UndoStackProvider>
      </FeatureFlagAdapterProvider>
    </NavigationProvider>
  );
  return render(
    queryClient ? (
      <QueryClientProvider client={queryClient}>{tree}</QueryClientProvider>
    ) : (
      tree
    )
  );
}

function pressUndoChord(
  target: Element,
  { shift = false, repeat = false }: { shift?: boolean; repeat?: boolean } = {}
): boolean {
  const event = new KeyboardEvent("keydown", {
    key: shift ? "Z" : "z",
    metaKey: true,
    shiftKey: shift,
    repeat,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  pushEntry = null;
  stackController = null;
  vi.spyOn(globalThis.navigator, "platform", "get").mockReturnValue("MacIntel");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the closed default", () => {
  it("attaches no listener, leaving the chord to the browser", async () => {
    mount({ flagOn: false });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    const prevented = pressUndoChord(
      document.querySelector("#plain") as Element
    );
    await settle();

    expect(prevented).toBe(false);
    expect(apiClient.put).not.toHaveBeenCalled();
  });
});

describe("focus inside something that owns its own undo", () => {
  it("does not act and does not preventDefault in a text input", async () => {
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    const prevented = pressUndoChord(
      document.querySelector("#field") as Element
    );
    await settle();

    expect(prevented).toBe(false);
    expect(apiClient.put).not.toHaveBeenCalled();
  });
});

describe("the undo chord on a surface that owns the top entry", () => {
  it("dispatches the registry's inverse as a real API request", async () => {
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    const prevented = pressUndoChord(
      document.querySelector("#plain") as Element
    );
    await settle();

    expect(prevented).toBe(true);
    expect(apiClient.put).toHaveBeenCalledWith(`/documents/${ARTIFACT_ID}`, {
      status: DocumentStatus.Draft,
    });
  });

  it("replays the forward call when redo follows undo", async () => {
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();
    apiClient.put.mockClear();

    pressUndoChord(document.querySelector("#plain") as Element, {
      shift: true,
    });
    await settle();

    expect(apiClient.put).toHaveBeenCalledWith(`/documents/${ARTIFACT_ID}`, {
      status: DocumentStatus.Approved,
    });
  });
});

describe("the undo chord on a surface that does NOT own the top entry", () => {
  it("sends no request when the top entry belongs to another screen", async () => {
    mount({ flagOn: true, path: OTHER_SCOPE });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();

    expect(apiClient.put).not.toHaveBeenCalled();
  });
});

describe("when the inverse request fails", () => {
  it("leaves the entry on the stack so the chord can be pressed again", async () => {
    apiClient.put.mockRejectedValue(new Error("500"));
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();
    expect(apiClient.put).toHaveBeenCalledTimes(1);

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();

    expect(apiClient.put).toHaveBeenCalledTimes(2);
    expect(apiClient.put).toHaveBeenLastCalledWith(
      `/documents/${ARTIFACT_ID}`,
      { status: DocumentStatus.Draft }
    );
  });
});

describe("a chord pressed again before the first inverse settles", () => {
  function deferApi() {
    let release: () => void = () => undefined;
    apiClient.put.mockImplementation(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          release = () => resolve({});
        })
    );
    return () => release();
  }

  it("issues the inverse once, not twice", async () => {
    const release = deferApi();
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);
    const second = pressUndoChord(document.querySelector("#plain") as Element);
    await settle();

    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(second).toBe(true);

    act(() => {
      release();
    });
    await settle();
  });

  it("ignores the auto-repeat of a held chord", async () => {
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    const prevented = pressUndoChord(
      document.querySelector("#plain") as Element,
      { repeat: true }
    );
    await settle();

    expect(apiClient.put).not.toHaveBeenCalled();
    expect(prevented).toBe(true);
  });

  it("releases the reservation after a failed inverse so retry still works", async () => {
    apiClient.put.mockRejectedValue(new Error("500"));
    mount({ flagOn: true });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();
    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();

    expect(apiClient.put).toHaveBeenCalledTimes(2);
  });
});

describe("an empty stack", () => {
  it("sends nothing when there is no performed action", async () => {
    mount({ flagOn: true });

    pressUndoChord(document.querySelector("#plain") as Element);
    await settle();

    expect(apiClient.put).not.toHaveBeenCalled();
  });
});

describe("cache convergence after an undo or redo (ISS-10254)", () => {
  const TAG_ID = "tag-1";
  const DOCUMENT_LIST_KEY = documentKeys.list({ scope: "sessions" });
  const SESSION_USAGE_KEY = agentSessionKeys.usage("org", {});
  const TAG_LIST_KEY = tagKeys.lists();
  const FAVORITES_KEY = artifactFavoriteKeys.list();
  const OTHER_ARTIFACT_LINKS_KEY = artifactLinkKeys.list({
    artifactId: "artifact-other",
    resolved: true,
  });

  beforeEach(() => {
    for (const method of [apiClient.post, apiClient.put, apiClient.delete]) {
      method.mockImplementation(() => Promise.resolve({}));
    }
  });

  function tagApplyEntry(): UndoStackEntry {
    return {
      id: "entry-tag",
      kind: UndoMutationKind.ArtifactTagApply,
      scopeKey: SESSIONS_SCOPE,
      label: "Apply tag",
      context: {
        entity: { type: UndoEntityType.Artifact, ids: [ARTIFACT_ID] },
        priorValue: {},
        newValue: {},
        subject: { id: TAG_ID, label: "Urgent" },
        forwardChangedIds: [ARTIFACT_ID],
      },
    };
  }

  function seededClient(keys: readonly (readonly unknown[])[]): QueryClient {
    const client = createTestQueryClient();
    client.setDefaultOptions({
      queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
    });
    for (const key of keys) {
      client.setQueryData(key, { seeded: true });
    }
    return client;
  }

  function isInvalidated(client: QueryClient, key: readonly unknown[]) {
    return client.getQueryState(key)?.isInvalidated === true;
  }

  it("an undone status change invalidates the artifact views its forward write moves, not the tag list it leaves alone", async () => {
    const client = seededClient([
      DOCUMENT_LIST_KEY,
      SESSION_USAGE_KEY,
      TAG_LIST_KEY,
    ]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(client, DOCUMENT_LIST_KEY)).toBe(true);
    });
    expect(isInvalidated(client, SESSION_USAGE_KEY)).toBe(true);
    expect(isInvalidated(client, TAG_LIST_KEY)).toBe(false);
  });

  it("an undone tag apply invalidates the tag-write views and leaves session usage alone", async () => {
    const client = seededClient([DOCUMENT_LIST_KEY, SESSION_USAGE_KEY]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(tagApplyEntry());
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(client, DOCUMENT_LIST_KEY)).toBe(true);
    });
    expect(apiClient.delete).toHaveBeenCalledTimes(1);
    expect(isInvalidated(client, SESSION_USAGE_KEY)).toBe(false);
  });

  it("an undone favorite change invalidates the favorites list and the artifact views its bulk write moves", async () => {
    const client = seededClient([
      FAVORITES_KEY,
      SESSION_USAGE_KEY,
      TAG_LIST_KEY,
    ]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.({
        id: "entry-favorite",
        kind: UndoMutationKind.ArtifactFavoriteChange,
        scopeKey: SESSIONS_SCOPE,
        label: "Favorite",
        context: {
          entity: { type: UndoEntityType.Artifact, ids: [ARTIFACT_ID] },
          priorValue: { [ARTIFACT_ID]: false },
          newValue: { [ARTIFACT_ID]: true },
        },
      });
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(client, FAVORITES_KEY)).toBe(true);
    });
    expect(apiClient.post).toHaveBeenCalledWith(
      BatchMutationRoute.ArtifactsFavorites,
      { artifactIds: [ARTIFACT_ID], favorite: false }
    );
    expect(isInvalidated(client, SESSION_USAGE_KEY)).toBe(true);
    expect(isInvalidated(client, TAG_LIST_KEY)).toBe(false);
  });

  it("an undone project move invalidates every artifact-link view, which a status undo leaves alone", async () => {
    const moved = seededClient([OTHER_ARTIFACT_LINKS_KEY]);
    const control = seededClient([OTHER_ARTIFACT_LINKS_KEY]);
    mount({ flagOn: true, queryClient: moved });
    act(() => {
      pushEntry?.({
        id: "entry-project",
        kind: UndoMutationKind.ArtifactProjectChange,
        scopeKey: SESSIONS_SCOPE,
        label: "Move",
        context: {
          entity: { type: UndoEntityType.Artifact, ids: [ARTIFACT_ID] },
          priorValue: { [ARTIFACT_ID]: "project-a" },
          newValue: { [ARTIFACT_ID]: "project-b" },
        },
      });
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(moved, OTHER_ARTIFACT_LINKS_KEY)).toBe(true);
    });
    cleanup();

    mount({ flagOn: true, queryClient: control });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });
    pressUndoChord(document.querySelector("#plain") as Element);
    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalled();
    });
    await settle();
    expect(isInvalidated(control, OTHER_ARTIFACT_LINKS_KEY)).toBe(false);
  });

  it("an undone status change refreshes the artifact's cached activity feed, as its forward write does", async () => {
    const client = seededClient([]);
    client.setQueryData(artifactActivityFeedKeys.detail(ARTIFACT_ID), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [null],
    });
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(
        artifactActivityFeedPath(ARTIFACT_ID, null)
      );
    });
  });

  it("an undone bulk status change invalidates every artifact-link view, as its forward write does", async () => {
    const client = seededClient([OTHER_ARTIFACT_LINKS_KEY]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.({
        id: "entry-bulk-status",
        kind: UndoMutationKind.ArtifactBulkStatusChange,
        scopeKey: SESSIONS_SCOPE,
        label: "Change status",
        context: {
          entity: { type: UndoEntityType.Artifact, ids: [ARTIFACT_ID] },
          priorValue: { [ARTIFACT_ID]: DocumentStatus.Draft },
          newValue: { [ARTIFACT_ID]: DocumentStatus.Approved },
        },
      });
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(client, OTHER_ARTIFACT_LINKS_KEY)).toBe(true);
    });
  });

  it("a redo converges the same families the undo did", async () => {
    const client = seededClient([DOCUMENT_LIST_KEY, SESSION_USAGE_KEY]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });
    pressUndoChord(document.querySelector("#plain") as Element);
    await waitFor(() => {
      expect(isInvalidated(client, DOCUMENT_LIST_KEY)).toBe(true);
    });
    await waitFor(() => {
      expect(stackController?.resolveRedo(SESSIONS_SCOPE).status).toBe(
        UndoRequestStatus.Ready
      );
    });
    await settle();
    client.setQueryData(DOCUMENT_LIST_KEY, { seeded: true });
    client.setQueryData(SESSION_USAGE_KEY, { seeded: true });

    pressUndoChord(document.querySelector("#plain") as Element, {
      shift: true,
    });

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenLastCalledWith(
        `/documents/${ARTIFACT_ID}`,
        { status: DocumentStatus.Approved }
      );
    });
    await waitFor(() => {
      expect(isInvalidated(client, DOCUMENT_LIST_KEY)).toBe(true);
    });
    expect(isInvalidated(client, SESSION_USAGE_KEY)).toBe(true);
  });

  it("commits the undo without waiting for an active view's refetch to finish", async () => {
    const client = seededClient([]);
    const pendingRefetch = new QueryObserver(client, {
      queryKey: documentKeys.list({ scope: "pending-refetch" }),
      queryFn: () => new Promise<never>(() => undefined),
    });
    const unsubscribe = pendingRefetch.subscribe(() => undefined);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(stackController?.resolveRedo(SESSIONS_SCOPE).status).toBe(
        UndoRequestStatus.Ready
      );
    });
    expect(pendingRefetch.getCurrentResult().fetchStatus).toBe("fetching");
    unsubscribe();
  });

  it("still converges when the inverse fails part-way, and keeps the entry for a retry", async () => {
    apiClient.put.mockRejectedValue(new Error("500"));
    const client = seededClient([DOCUMENT_LIST_KEY]);
    mount({ flagOn: true, queryClient: client });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(client, DOCUMENT_LIST_KEY)).toBe(true);
    });
    await settle();
    expect(stackController?.resolveUndo(SESSIONS_SCOPE).status).toBe(
      UndoRequestStatus.Ready
    );
  });

  it("converges a separately hosted cache, such as the desktop branches client", async () => {
    const ambient = seededClient([]);
    const branches = seededClient([branchRowQueryKeys.lists]);
    mount({
      flagOn: true,
      queryClient: ambient,
      extraQueryClients: [branches],
    });
    act(() => {
      pushEntry?.(statusEntry(SESSIONS_SCOPE));
    });

    pressUndoChord(document.querySelector("#plain") as Element);

    await waitFor(() => {
      expect(isInvalidated(branches, branchRowQueryKeys.lists)).toBe(true);
    });
  });
});
