import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign";
import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import {
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  batchItemApplied,
  batchItemAppliedWithOutcome,
  batchItemFailed,
  batchItemProjectClearResult,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { toast } from "@repo/design-system/components/ui/sonner";
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  createAgentSessionListItemFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { useSessionsRegisteredBulkActions } from "../use-sessions-registered-bulk-actions";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const CURRENT_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const TARGET_PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION_ID = "44444444-4444-4444-8444-444444444444";
const UNFILED_SESSION_ID = "55555555-5555-4555-8555-555555555555";
const ANOTHER_MOVED_SESSION_ID = "66666666-6666-4666-8666-666666666666";

describe("useSessionsRegisteredBulkActions", () => {
  it("publishes Move to project Undo and restores the previous project", async () => {
    const requests: unknown[] = [];
    const item = createAgentSessionListItemFixture({
      id: SESSION_ID,
      project: {
        id: CURRENT_PROJECT_ID,
        name: "TEST ONLY: Current project",
        slug: "current-project",
      },
    });
    const row = createSessionTableRowFixture({
      id: SESSION_ID,
      name: "TEST ONLY: Session",
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "POST",
            path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
            respond: ({ body }) => {
              requests.push(body);
              return {
                results: [batchItemApplied(SESSION_ID)],
                transactionId: `transaction-${requests.length}`,
              };
            },
          },
        ]}
        enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
        queryData={[
          [
            projectKeys.list({ teamId: undefined }),
            [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
          ],
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const { result } = renderHook(
      () =>
        useSessionsRegisteredBulkActions({
          items: [item],
          tagActions: [],
        }),
      { wrapper }
    );
    if (typeof result.current.actions !== "function") {
      throw new Error("Expected registered Sessions actions");
    }
    const move = result.current
      .actions([row])
      .find((action) => action.id === ArtifactBulkAction.ChangeProject);
    if (move?.kind !== "picker") {
      throw new Error("Expected Move to project picker");
    }
    const option = move.options.find(
      (candidate) => candidate.id === TARGET_PROJECT_ID
    );
    if (!option) {
      throw new Error("Expected target project option");
    }

    await act(async () => {
      await move.onSelect([SESSION_ID], option, {
        clear: vi.fn(),
        retain: vi.fn(),
      });
    });

    expect(toast.success).toHaveBeenCalledWith(
      `${MOVE_TO_PROJECT_BULK_ACTION_LABEL} applied to 1 sessions`,
      { action: { label: "Undo", onClick: expect.any(Function) } }
    );
    const toastOptions = vi.mocked(toast.success).mock.calls[0]?.[1];
    const toastAction = toastOptions?.action;
    const undo =
      toastAction &&
      typeof toastAction === "object" &&
      "onClick" in toastAction &&
      typeof toastAction.onClick === "function"
        ? toastAction.onClick
        : undefined;
    if (!undo) {
      throw new Error("Expected Undo toast action");
    }
    await act(async () => {
      await Reflect.apply(undo, undefined, []);
    });

    expect(requests).toEqual([
      {
        sessionIds: [SESSION_ID],
        field: AgentSessionBulkAssignField.Project,
        value: TARGET_PROJECT_ID,
      },
      {
        sessionIds: [SESSION_ID],
        field: AgentSessionBulkAssignField.Project,
        value: CURRENT_PROJECT_ID,
      },
    ]);
  });

  it("offers no Assign owner action for a sessions-only selection", () => {
    const item = createAgentSessionListItemFixture({ id: SESSION_ID });
    const row = createSessionTableRowFixture({ id: SESSION_ID });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
        queryData={[
          [
            projectKeys.list({ teamId: undefined }),
            [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
          ],
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const { result } = renderHook(
      () => useSessionsRegisteredBulkActions({ items: [item], tagActions: [] }),
      { wrapper }
    );
    if (typeof result.current.actions !== "function") {
      throw new Error("Expected registered Sessions actions");
    }
    const ids = result.current.actions([row]).map((action) => action.id);

    expect(ids).toContain(ArtifactBulkAction.ChangeProject);
    expect(ids).not.toContain(ArtifactBulkAction.ChangeOwner);
  });

  it.each([
    {
      scenario: "restores the actual projects after concurrent moves",
      removedProject: TARGET_PROJECT_ID,
      restoredToTarget: [SESSION_ID, ANOTHER_MOVED_SESSION_ID],
      missingTarget: false,
      refusedFirstRestore: false,
    },
    {
      scenario: "reports a missing target after restoring the valid items",
      removedProject: "invalid-project-id",
      restoredToTarget: [ANOTHER_MOVED_SESSION_ID],
      missingTarget: true,
      refusedFirstRestore: false,
    },
    {
      scenario: "restores later projects after the first project refuses",
      removedProject: TARGET_PROJECT_ID,
      restoredToTarget: [SESSION_ID, ANOTHER_MOVED_SESSION_ID],
      missingTarget: false,
      refusedFirstRestore: true,
    },
  ])(
    "ISS-13570 AC-1 / ISS-14391 AC-13570-V2-3: Remove project Undo $scenario",
    async ({
      removedProject,
      restoredToTarget,
      missingTarget,
      refusedFirstRestore,
    }) => {
      const requests: unknown[] = [];
      const selectedIds = [
        SESSION_ID,
        ANOTHER_MOVED_SESSION_ID,
        OTHER_SESSION_ID,
        UNFILED_SESSION_ID,
      ];
      const items = selectedIds.map((id) =>
        createAgentSessionListItemFixture({ id, project: CURRENT_PROJECT })
      );
      const wrapper = ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders
          apiRoutes={[
            {
              method: "POST",
              path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
              respond: ({ body }) => {
                requests.push(body);
                if (requests.length === 1) {
                  return {
                    results: [
                      batchItemProjectClearResult(SESSION_ID, removedProject),
                      batchItemProjectClearResult(
                        ANOTHER_MOVED_SESSION_ID,
                        TARGET_PROJECT_ID
                      ),
                      batchItemProjectClearResult(
                        OTHER_SESSION_ID,
                        CURRENT_PROJECT_ID
                      ),
                      batchItemProjectClearResult(UNFILED_SESSION_ID, null),
                    ],
                  };
                }
                const restoredIds =
                  requests.length === 2 ? restoredToTarget : [OTHER_SESSION_ID];
                const refused = refusedFirstRestore && requests.length === 2;
                return {
                  results: refused
                    ? restoredIds.map((id) =>
                        batchItemFailed(
                          id,
                          BatchItemFailureCode.ArtifactsNotFound
                        )
                      )
                    : restoredIds.map(batchItemApplied),
                };
              },
            },
          ]}
          enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
          queryData={[
            [
              projectKeys.list({ teamId: undefined }),
              [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
            ],
          ]}
        >
          {children}
        </AppCoreStoryProviders>
      );
      const { result } = renderHook(
        () =>
          useSessionsRegisteredBulkActions({
            items,
            tagActions: [],
          }),
        { wrapper }
      );
      if (typeof result.current.actions !== "function") {
        throw new Error("Expected registered Sessions actions");
      }
      const move = result.current
        .actions(selectedIds.map((id) => createSessionTableRowFixture({ id })))
        .find((action) => action.id === ArtifactBulkAction.ChangeProject);
      if (move?.kind !== "picker") {
        throw new Error("Expected Move to project picker");
      }

      expect(move.options.map((option) => option.label)).toEqual([
        "TEST ONLY: Target project",
        "Remove project",
      ]);
      const remove = move.options.at(-1);
      if (!remove) {
        throw new Error("Expected the Remove project option");
      }
      const { container } = render(remove.content);
      expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(container.textContent).toBe("Remove project");
      expect(container.firstElementChild).toHaveClass(
        "text-muted-foreground",
        "group-hover:text-foreground"
      );

      await act(async () => {
        await move.onSelect(selectedIds, remove, {
          clear: vi.fn(),
          retain: vi.fn(),
        });
      });

      expect(toast.success).toHaveBeenLastCalledWith(
        "Project removed from 3 sessions",
        {
          action: { label: "Undo", onClick: expect.any(Function) },
        }
      );
      const toastAction = vi.mocked(toast.success).mock.lastCall?.[1]?.action;
      const undo =
        toastAction &&
        typeof toastAction === "object" &&
        "onClick" in toastAction &&
        typeof toastAction.onClick === "function"
          ? toastAction.onClick
          : undefined;
      if (!undo) {
        throw new Error("Expected Undo toast action");
      }
      vi.mocked(toast.error).mockClear();
      await act(async () => {
        await Reflect.apply(undo, undefined, []);
      });

      expect(requests).toEqual([
        {
          sessionIds: selectedIds,
          field: AgentSessionBulkAssignField.Project,
          value: null,
        },
        {
          sessionIds: restoredToTarget,
          field: AgentSessionBulkAssignField.Project,
          value: TARGET_PROJECT_ID,
        },
        {
          sessionIds: [OTHER_SESSION_ID],
          field: AgentSessionBulkAssignField.Project,
          value: CURRENT_PROJECT_ID,
        },
      ]);
      if (missingTarget || refusedFirstRestore) {
        expect(toast.error).toHaveBeenCalledOnce();
        expect(toast.error).toHaveBeenLastCalledWith(
          "Couldn't undo remove project"
        );
      } else {
        expect(toast.error).not.toHaveBeenCalled();
      }
    }
  );

  it("ISS-13570 V-2 Remove project toasts Project removed from 1 session and from 2 sessions, using the committed outcomes", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "POST",
            path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
            respond: () => ({
              results: [
                batchItemProjectClearResult(SESSION_ID, CURRENT_PROJECT_ID),
                batchItemProjectClearResult(
                  OTHER_SESSION_ID,
                  CURRENT_PROJECT_ID
                ),
                batchItemAppliedWithOutcome(
                  UNFILED_SESSION_ID,
                  BatchItemAppliedOutcome.NotPresent
                ),
              ],
              transactionId: "transaction-remove",
            }),
          },
        ]}
        enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
        queryData={[
          [
            projectKeys.list({ teamId: undefined }),
            [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
          ],
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const { result } = renderHook(
      () =>
        useSessionsRegisteredBulkActions({
          items: [
            ...[SESSION_ID, OTHER_SESSION_ID].map((id) =>
              createAgentSessionListItemFixture({
                id,
                project: CURRENT_PROJECT,
              })
            ),
            createAgentSessionListItemFixture({
              id: UNFILED_SESSION_ID,
              project: null,
            }),
          ],
          tagActions: [],
        }),
      { wrapper }
    );
    const { actions } = result.current;
    if (typeof actions !== "function") {
      throw new Error("Expected registered Sessions actions");
    }
    const removeFrom = async (ids: readonly string[]) => {
      const move = actions(
        ids.map((id) => createSessionTableRowFixture({ id }))
      ).find((action) => action.id === ArtifactBulkAction.ChangeProject);
      const remove = move?.kind === "picker" ? move.options.at(-1) : undefined;
      if (move?.kind !== "picker" || !remove) {
        throw new Error("Expected the Remove project option");
      }
      await act(async () => {
        await move.onSelect(ids, remove, { clear: vi.fn(), retain: vi.fn() });
      });
    };
    const undoAction = {
      action: { label: "Undo", onClick: expect.any(Function) },
    };

    await removeFrom([SESSION_ID]);
    expect(toast.success).toHaveBeenLastCalledWith(
      "Project removed from 1 session",
      undoAction
    );

    await removeFrom([SESSION_ID, OTHER_SESSION_ID]);
    expect(toast.success).toHaveBeenLastCalledWith(
      "Project removed from 2 sessions",
      undoAction
    );

    await removeFrom([SESSION_ID, UNFILED_SESSION_ID]);
    expect(toast.success).toHaveBeenLastCalledWith(
      "Project removed from 1 session",
      undoAction
    );
  });

  it("ISS-13570 V-2 Remove project counts an older server's outcome-less results only for rows the list showed filed and restores that project", async () => {
    const requests: unknown[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "POST",
            path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
            respond: ({ body }) => {
              requests.push(body);
              if (requests.length === 1) {
                return {
                  results: [
                    batchItemProjectClearResult(SESSION_ID, TARGET_PROJECT_ID),
                    batchItemApplied(OTHER_SESSION_ID),
                    batchItemApplied(UNFILED_SESSION_ID),
                    batchItemAppliedWithOutcome(
                      ANOTHER_MOVED_SESSION_ID,
                      BatchItemAppliedOutcome.NotPresent
                    ),
                  ],
                  transactionId: "transaction-remove-mixed-servers",
                };
              }
              return {
                results: [SESSION_ID, OTHER_SESSION_ID].map(batchItemApplied),
              };
            },
          },
        ]}
        enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
        queryData={[
          [
            projectKeys.list({ teamId: undefined }),
            [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
          ],
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const selectedIds = [
      SESSION_ID,
      OTHER_SESSION_ID,
      UNFILED_SESSION_ID,
      ANOTHER_MOVED_SESSION_ID,
    ];
    const { result } = renderHook(
      () =>
        useSessionsRegisteredBulkActions({
          items: [
            ...[SESSION_ID, OTHER_SESSION_ID, ANOTHER_MOVED_SESSION_ID].map(
              (id) =>
                createAgentSessionListItemFixture({
                  id,
                  project: CURRENT_PROJECT,
                })
            ),
            createAgentSessionListItemFixture({
              id: UNFILED_SESSION_ID,
              project: null,
            }),
          ],
          tagActions: [],
        }),
      { wrapper }
    );
    if (typeof result.current.actions !== "function") {
      throw new Error("Expected registered Sessions actions");
    }
    const move = result.current
      .actions(selectedIds.map((id) => createSessionTableRowFixture({ id })))
      .find((action) => action.id === ArtifactBulkAction.ChangeProject);
    const remove = move?.kind === "picker" ? move.options.at(-1) : undefined;
    if (move?.kind !== "picker" || !remove) {
      throw new Error("Expected the Remove project option");
    }
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();

    await act(async () => {
      await move.onSelect(selectedIds, remove, {
        clear: vi.fn(),
        retain: vi.fn(),
      });
    });

    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenLastCalledWith(
      "Project removed from 2 sessions",
      { action: { label: "Undo", onClick: expect.any(Function) } }
    );
    const toastAction = vi.mocked(toast.success).mock.lastCall?.[1]?.action;
    const undo =
      toastAction &&
      typeof toastAction === "object" &&
      "onClick" in toastAction &&
      typeof toastAction.onClick === "function"
        ? toastAction.onClick
        : undefined;
    if (!undo) {
      throw new Error("Expected Undo toast action");
    }
    await act(async () => {
      await Reflect.apply(undo, undefined, []);
    });

    expect(requests).toEqual([
      {
        sessionIds: selectedIds,
        field: AgentSessionBulkAssignField.Project,
        value: null,
      },
      {
        sessionIds: [SESSION_ID],
        field: AgentSessionBulkAssignField.Project,
        value: TARGET_PROJECT_ID,
      },
      {
        sessionIds: [OTHER_SESSION_ID],
        field: AgentSessionBulkAssignField.Project,
        value: CURRENT_PROJECT_ID,
      },
    ]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    {
      scenario: "the filed session is refused",
      results: [
        batchItemFailed(SESSION_ID, BatchItemFailureCode.ArtifactsNotFound),
        batchItemAppliedWithOutcome(
          UNFILED_SESSION_ID,
          BatchItemAppliedOutcome.NotPresent
        ),
      ],
      retained: [SESSION_ID],
    },
    {
      scenario: "another client already cleared the filed session",
      results: [SESSION_ID, UNFILED_SESSION_ID].map((id) =>
        batchItemAppliedWithOutcome(id, BatchItemAppliedOutcome.NotPresent)
      ),
      retained: [],
    },
  ])(
    "ISS-13570 V-2 Remove project shows no success toast when $scenario",
    async ({ results, retained }) => {
      const wrapper = ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders
          apiRoutes={[
            {
              method: "POST",
              path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
              respond: () => ({
                results,
                transactionId: "transaction-remove-none",
              }),
            },
          ]}
          enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
          queryData={[
            [
              projectKeys.list({ teamId: undefined }),
              [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
            ],
          ]}
        >
          {children}
        </AppCoreStoryProviders>
      );
      const { result } = renderHook(
        () =>
          useSessionsRegisteredBulkActions({
            items: [
              createAgentSessionListItemFixture({
                id: SESSION_ID,
                project: CURRENT_PROJECT,
              }),
              createAgentSessionListItemFixture({
                id: UNFILED_SESSION_ID,
                project: null,
              }),
            ],
            tagActions: [],
          }),
        { wrapper }
      );
      const { actions } = result.current;
      if (typeof actions !== "function") {
        throw new Error("Expected registered Sessions actions");
      }
      const ids = [SESSION_ID, UNFILED_SESSION_ID];
      const move = actions(
        ids.map((id) => createSessionTableRowFixture({ id }))
      ).find((action) => action.id === ArtifactBulkAction.ChangeProject);
      const remove = move?.kind === "picker" ? move.options.at(-1) : undefined;
      if (move?.kind !== "picker" || !remove) {
        throw new Error("Expected the Remove project option");
      }
      vi.mocked(toast.success).mockClear();
      vi.mocked(toast.error).mockClear();
      const retain = vi.fn();

      await act(async () => {
        await move.onSelect(ids, remove, { clear: vi.fn(), retain });
      });

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith("Couldn't remove project");
      expect(retain).toHaveBeenCalledWith(retained);
    }
  );

  it("ISS-13570 V-2 names only the Remove project option in the failure toast when a named project has the same label as Remove project", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "POST",
            path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
            respond: () => ({}),
            status: 500,
          },
        ]}
        enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
        queryData={[
          [
            projectKeys.list({ teamId: undefined }),
            [{ id: TARGET_PROJECT_ID, name: "Remove project" }],
          ],
        ]}
      >
        {children}
      </AppCoreStoryProviders>
    );
    const { result } = renderHook(
      () =>
        useSessionsRegisteredBulkActions({
          items: [
            createAgentSessionListItemFixture({
              id: SESSION_ID,
              project: CURRENT_PROJECT,
            }),
          ],
          tagActions: [],
        }),
      { wrapper }
    );
    if (typeof result.current.actions !== "function") {
      throw new Error("Expected registered Sessions actions");
    }
    const move = result.current
      .actions([createSessionTableRowFixture({ id: SESSION_ID })])
      .find((action) => action.id === ArtifactBulkAction.ChangeProject);
    if (move?.kind !== "picker") {
      throw new Error("Expected Move to project picker");
    }
    expect(move.options.map((option) => option.label)).toEqual([
      "Remove project",
      "Remove project",
    ]);
    const [named, remove] = move.options;
    if (!(named && remove)) {
      throw new Error("Expected the named project and Remove project options");
    }
    const selection = { clear: vi.fn(), retain: vi.fn() };

    vi.mocked(toast.error).mockClear();
    await act(async () => {
      await move.onSelect([SESSION_ID], named, selection);
    });
    expect(toast.error).toHaveBeenCalledWith("Couldn't move to project");
    expect(toast.error).not.toHaveBeenCalledWith("Couldn't remove project");

    vi.mocked(toast.error).mockClear();
    await act(async () => {
      await move.onSelect([SESSION_ID], remove, selection);
    });
    expect(toast.error).toHaveBeenCalledWith("Couldn't remove project");
    expect(toast.error).not.toHaveBeenCalledWith("Couldn't move to project");
  });

  it("ISS-14343 AC-14343-1 lists the projects without Remove project when every selected session has no project", () => {
    expect(
      moveOptionLabels([
        { id: SESSION_ID, project: null },
        { id: OTHER_SESSION_ID, project: null },
      ])
    ).toEqual(["TEST ONLY: Target project"]);
  });

  it("ISS-14343 AC-14343-2 lists Remove project last when every selected session has a project", () => {
    expect(
      moveOptionLabels([
        { id: SESSION_ID, project: CURRENT_PROJECT },
        { id: OTHER_SESSION_ID, project: CURRENT_PROJECT },
      ])
    ).toEqual(["TEST ONLY: Target project", "Remove project"]);
  });

  it("ISS-14343 AC-14343-2 lists Remove project last when one selected session has a project and one has none", () => {
    expect(
      moveOptionLabels([
        { id: SESSION_ID, project: null },
        { id: OTHER_SESSION_ID, project: CURRENT_PROJECT },
      ])
    ).toEqual(["TEST ONLY: Target project", "Remove project"]);
  });
});

const CURRENT_PROJECT = {
  id: CURRENT_PROJECT_ID,
  name: "TEST ONLY: Current project",
  slug: "current-project",
};

function moveOptionLabels(
  sessions: readonly { id: string; project: typeof CURRENT_PROJECT | null }[]
): string[] {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders
      enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
      queryData={[
        [
          projectKeys.list({ teamId: undefined }),
          [{ id: TARGET_PROJECT_ID, name: "TEST ONLY: Target project" }],
        ],
      ]}
    >
      {children}
    </AppCoreStoryProviders>
  );
  const { result } = renderHook(
    () =>
      useSessionsRegisteredBulkActions({
        items: sessions.map((session) =>
          createAgentSessionListItemFixture(session)
        ),
        tagActions: [],
      }),
    { wrapper }
  );
  if (typeof result.current.actions !== "function") {
    throw new Error("Expected registered Sessions actions");
  }
  const move = result.current
    .actions(
      sessions.map((session) =>
        createSessionTableRowFixture({ id: session.id })
      )
    )
    .find((action) => action.id === ArtifactBulkAction.ChangeProject);
  if (move?.kind !== "picker") {
    throw new Error("Expected Move to project picker");
  }
  return move.options.map((option) => option.label);
}
