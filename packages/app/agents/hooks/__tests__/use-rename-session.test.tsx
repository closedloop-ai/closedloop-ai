import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { agentSessionKeys } from "../agent-session-keys";
import { useRenameSession } from "../use-rename-session";

const SESSION_ID = "55555555-5555-4555-8555-555555555551";
const OTHER_SESSION_ID = "55555555-5555-4555-8555-555555555552";
const LIST_KEY = agentSessionKeys.lists();
const COLLECTED_NAME = "agent/refactor-auth-guard";
const toastError = vi.hoisted(() => vi.fn());

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: toastError },
}));

type CachedList = { items: { id: string; name: string }[]; total: number };

function cachedList(): CachedList {
  return {
    items: [
      { id: SESSION_ID, name: COLLECTED_NAME },
      { id: OTHER_SESSION_ID, name: "agent/untouched" },
    ],
    total: 2,
  };
}

function wrapperWith(respond: () => unknown) {
  return ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders
      apiRoutes={[{ method: "PATCH", path: "/agent-sessions/*", respond }]}
      queryData={[[LIST_KEY, cachedList()]]}
    >
      {children}
    </AppCoreStoryProviders>
  );
}

function renderRename(respond: () => unknown) {
  return renderHook(
    () => ({
      mutation: useRenameSession(ArtifactStatusEditSurface.InlineCell),
      queryClient: useQueryClient(),
    }),
    { wrapper: wrapperWith(respond) }
  );
}

describe("useRenameSession", () => {
  it("rewrites only the renamed session in every cached read", async () => {
    const { result } = renderRename(() => ({}));

    await act(async () => {
      await result.current.mutation.mutateAsync({
        sessionId: SESSION_ID,
        name: "auth guard rewrite",
        expectedName: COLLECTED_NAME,
      });
    });
    await waitFor(() => expect(result.current.mutation.isSuccess).toBe(true));

    const cached =
      result.current.queryClient.getQueryData<CachedList>(LIST_KEY);
    expect(cached?.items).toEqual([
      { id: SESSION_ID, name: "auth guard rewrite" },
      { id: OTHER_SESSION_ID, name: "agent/untouched" },
    ]);
  });

  it("rolls the cached name back when the server refuses", async () => {
    const { result } = renderRename(() => {
      throw new Error("refused");
    });

    await act(async () => {
      await result.current.mutation
        .mutateAsync({
          sessionId: SESSION_ID,
          name: "never lands",
          expectedName: COLLECTED_NAME,
        })
        .catch(() => {});
    });
    await waitFor(() => expect(result.current.mutation.isError).toBe(true));

    const cached =
      result.current.queryClient.getQueryData<CachedList>(LIST_KEY);
    expect(cached?.items[0]).toEqual({
      id: SESSION_ID,
      name: COLLECTED_NAME,
    });
    expect(
      result.current.queryClient.getMutationCache().getAll()[0]?.options.meta
    ).toBeUndefined();
  });

  it.each([
    ["sends no feedback owner", undefined],
    ["still owns its adjacent feedback", () => true],
  ])("toasts nothing for a refusal whose caller %s", async (_case, owner) => {
    toastError.mockClear();
    const { result } = renderRename(() => {
      throw new Error("refused");
    });

    await act(async () => {
      await result.current.mutation
        .mutateAsync({
          sessionId: SESSION_ID,
          name: "never lands",
          expectedName: COLLECTED_NAME,
          ...(owner ? { recoverableErrorOwner: owner } : {}),
        })
        .catch(() => undefined);
    });

    expect(toastError).not.toHaveBeenCalled();
  });

  it("restores the shared toast when the adjacent rename owner unmounts", async () => {
    toastError.mockClear();
    const { result } = renderRename(() => {
      throw new Error("refused");
    });

    await act(async () => {
      await result.current.mutation
        .mutateAsync({
          sessionId: SESSION_ID,
          name: "never lands",
          expectedName: COLLECTED_NAME,
          recoverableErrorOwner: () => false,
        })
        .catch(() => undefined);
    });

    expect(toastError).toHaveBeenCalledOnce();
  });

  it("invalidates this session's detail without touching its events pages or a sibling's detail", async () => {
    const scope = "cloud";
    const eventsKey = agentSessionKeys.eventsPages(scope, SESSION_ID, "c0");
    const ownDetail = agentSessionKeys.detail(scope, SESSION_ID);
    const siblingDetail = agentSessionKeys.detail(scope, OTHER_SESSION_ID);
    const { result } = renderRename(() => ({}));

    act(() => {
      result.current.queryClient.setQueryData(eventsKey, { pages: ["e1"] });
      result.current.queryClient.setQueryData(ownDetail, { id: SESSION_ID });
      result.current.queryClient.setQueryData(siblingDetail, {
        id: OTHER_SESSION_ID,
      });
    });

    await act(async () => {
      await result.current.mutation.mutateAsync({
        sessionId: SESSION_ID,
        name: "auth guard rewrite",
        expectedName: COLLECTED_NAME,
      });
    });
    await waitFor(() => expect(result.current.mutation.isSuccess).toBe(true));

    const invalidated = (key: readonly unknown[]) =>
      result.current.queryClient.getQueryState(key)?.isInvalidated;
    expect(invalidated(ownDetail)).toBe(true);
    expect(invalidated(eventsKey)).toBe(false);
    expect(invalidated(siblingDetail)).toBe(false);
  });

  it("does not roll a failed rename back into another org's cache", async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    const { result } = renderHook(
      () => ({
        mutation: useRenameSession(ArtifactStatusEditSurface.InlineCell),
        queryClient: useQueryClient(),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <AppCoreStoryProviders
            apiRoutes={[
              {
                method: "PATCH",
                path: "/agent-sessions/*",
                respond: async () => {
                  await gate;
                  throw new Error("refused");
                },
              },
            ]}
            queryData={[[LIST_KEY, cachedList()]]}
          >
            <SwitchableOrg>{children}</SwitchableOrg>
          </AppCoreStoryProviders>
        ),
      }
    );

    const failed = result.current.mutation
      .mutateAsync({
        sessionId: SESSION_ID,
        name: "started in org A",
        expectedName: COLLECTED_NAME,
      })
      .catch(() => {});

    await waitFor(() =>
      expect(
        result.current.queryClient.getQueryData<CachedList>(LIST_KEY)?.items[0]
          .name
      ).toBe("started in org A")
    );

    act(() => {
      switchOrg?.("org_b");
    });
    await act(async () => {
      release?.();
      await failed;
    });
    await waitFor(() => expect(result.current.mutation.isError).toBe(true));

    expect(
      result.current.queryClient.getQueryData<CachedList>(LIST_KEY)?.items[0]
        .name
    ).toBe("started in org A");
  });
});

let switchOrg: ((orgId: string) => void) | null = null;

function SwitchableOrg({ children }: { children: ReactNode }) {
  const [orgId, setOrgId] = useState("org_a");
  switchOrg = setOrgId;
  const adapter = useMemo(
    () => ({
      useAuthSnapshot: () => ({
        getToken: () => Promise.resolve(null),
        isLoaded: true,
        orgId,
        userId: "user_1",
      }),
    }),
    [orgId]
  );
  return (
    <AuthAdapterProvider adapter={adapter}>{children}</AuthAdapterProvider>
  );
}
