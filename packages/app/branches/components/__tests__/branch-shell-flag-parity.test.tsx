import { BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY } from "@repo/api/src/types/branch-detail-metric-honesty-flag";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY } from "@repo/api/src/types/branch-timeline-cost-fallback-marker-flag";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { BranchShellView } from "../branch-shell-view";
import {
  baseProps,
  inertBranchesDataSource,
  makeDetail,
  makeSelectedPullRequest,
} from "./branch-detail-page.fixtures";

const SHELL_PANEL_FLAG_KEYS = [
  BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY,
  BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY,
] as const;

const ALL_PINNED = SHELL_PANEL_FLAG_KEYS;

const DETAIL_ID = "b-1";
const SHELL_DETAIL = makeDetail({
  id: DETAIL_ID,
  selectedPullRequest: makeSelectedPullRequest(),
});

function createRecordingFeatureFlagAdapter(enabled: readonly string[]) {
  const queried = new Set<string>();
  const on = new Set(enabled);
  const adapter: FeatureFlagAdapter = {
    useFeatureFlagEnabled: (key: string) => {
      queried.add(key);
      return on.has(key);
    },
  };
  return { adapter, queried };
}

const FILES_ROUTE: FixtureRoute = {
  method: "GET",
  path: `/branches/${DETAIL_ID}/selected-pull-request/files`,
  respond: () => null,
  status: 500,
};

function renderShell(ui: ReactElement, adapter: FeatureFlagAdapter) {
  return render(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders apiRoutes={[FILES_ROUTE]}>
        <FeatureFlagAdapterProvider adapter={adapter}>
          <BranchesDataSourceProvider dataSource={inertBranchesDataSource()}>
            {children}
          </BranchesDataSourceProvider>
        </FeatureFlagAdapterProvider>
      </AppCoreStoryProviders>
    ),
  });
}

afterEach(cleanup);

describe("Branch shell feature-flag parity", () => {
  it("queries every shipped Branch detail flag across the shell's tabs", async () => {
    const queried = await collectShellFlagReads();

    const dropped = SHELL_PANEL_FLAG_KEYS.filter((key) => !queried.has(key));
    expect(dropped).toEqual([]);
  });
});

async function collectShellFlagReads(): Promise<ReadonlySet<string>> {
  const { adapter, queried } = createRecordingFeatureFlagAdapter(ALL_PINNED);
  renderShell(
    <BranchShellView {...baseProps({ detail: SHELL_DETAIL })} />,
    adapter
  );
  await waitFor(() =>
    expect(
      screen.getByRole("tab", {
        name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Artifact],
      })
    ).toBeVisible()
  );
  for (const tab of [
    ArtifactDetailTab.Details,
    ArtifactDetailTab.Sessions,
    ArtifactDetailTab.Activity,
    ArtifactDetailTab.Artifact,
  ]) {
    await userEvent.click(
      screen.getByRole("tab", { name: ARTIFACT_DETAIL_TAB_LABELS[tab] })
    );
  }
  cleanup();
  return queried;
}
