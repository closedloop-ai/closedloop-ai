import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Priority } from "@repo/api/src/types/common";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import {
  BULK_PRIORITY_ACTION_LABEL,
  BULK_UNDO_LABEL,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { toast } from "@repo/design-system/components/ui/sonner";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  artifact,
  currentProjectArtifactListView,
  firstId,
  mountProjectArtifactList,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const DEPLOYMENT_ID = "44444444-4444-4444-8444-444444444444";
const requests = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn() }));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => requests,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
    isResolved: true,
  }),
}));

beforeEach(() => {
  resetProjectArtifactListMocks();
  requests.post.mockReset();
  requests.patch.mockReset();
  requests.post.mockImplementation(
    (_route: string, body: { documentIds: string[] }) =>
      Promise.resolve({
        results: body.documentIds.map(batchItemApplied),
        transactionId: "transaction-1",
      })
  );
  requests.patch.mockResolvedValue({});
});

describe("Project Detail selection bar with artifact-bulk-action-bar closed", () => {
  it("writes the selected Issue and Branch and offers Undo", async () => {
    const user = mountSelection(secondId, {
      ...artifact(secondId, "Branch"),
      type: ArtifactType.Branch,
      subtype: null,
    });

    await choosePriority(user, Priority.Urgent);

    await waitFor(() =>
      expect(requests.post).toHaveBeenCalledWith(
        `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        {
          documentIds: [firstId],
          priority: Priority.Urgent,
          surface: ArtifactStatusEditSurface.Bulk,
        }
      )
    );
    expect(requests.patch).toHaveBeenCalledWith(
      `/branches/${encodeURIComponent(secondId)}`,
      { priority: Priority.Urgent }
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          action: expect.objectContaining({ label: BULK_UNDO_LABEL }),
        })
      )
    );
  });

  it("writes the supported rows of a selection that includes a Deployment", async () => {
    const user = mountSelection(DEPLOYMENT_ID, {
      ...artifact(DEPLOYMENT_ID, "Deployment"),
      type: ArtifactType.Deployment,
      subtype: null,
    });

    await choosePriority(user, Priority.Urgent);
    const issueRow = { id: firstId, kind: ArtifactBulkKind.Issue };
    const deploymentRow = {
      id: DEPLOYMENT_ID,
      kind: ArtifactBulkKind.Deployment,
    };
    const { proceedLabel } = approvedMixedBulkActionCopy({
      actionLabel: BULK_PRIORITY_ACTION_LABEL,
      applicableRows: [issueRow],
      execute: () => Promise.resolve(true),
      inapplicableRows: [deploymentRow],
      selectedRows: [issueRow, deploymentRow],
    });
    await user.click(await screen.findByRole("button", { name: proceedLabel }));

    await waitFor(() =>
      expect(requests.post).toHaveBeenCalledWith(
        `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        {
          documentIds: [firstId],
          priority: Priority.Urgent,
          surface: ArtifactStatusEditSurface.Bulk,
        }
      )
    );
    expect(requests.patch).not.toHaveBeenCalled();
  });
});

function mountSelection(
  secondArtifactId: string,
  secondArtifact: ProjectTreeDetailsResponse["nodes"][number]["root"]
): ReturnType<typeof userEvent.setup> {
  mountProjectArtifactList("group=none", {
    ...tree,
    nodes: [tree.nodes[0]!, { root: secondArtifact, children: [] }],
  });
  act(() =>
    currentProjectArtifactListView().controller.setSelectedArtifactIds(
      new Set([firstId, secondArtifactId])
    )
  );
  const actions = currentProjectArtifactListView().host.bulkActions;
  if (!isValidElement(actions)) {
    throw new Error("Expected project list action host");
  }
  render(actions, {
    wrapper: createWrapperWithClient(createTestQueryClient()),
  });
  return userEvent.setup();
}

async function choosePriority(
  user: ReturnType<typeof userEvent.setup>,
  priority: Priority
) {
  await user.click(
    screen.getByRole("button", { name: BULK_PRIORITY_ACTION_LABEL })
  );
  await user.click(
    screen.getByRole("menuitem", { name: PRIORITY_LABELS[priority] })
  );
}
