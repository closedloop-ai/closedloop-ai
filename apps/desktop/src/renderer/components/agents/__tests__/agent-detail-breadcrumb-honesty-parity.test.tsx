import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { makeDetail } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { AGENT_BREADCRUMB_HONESTY_PARITY } from "@repo/app/agents/lib/agent-breadcrumb-honesty-parity";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { detailMock, featureFlagEnabledMock } = vi.hoisted(() => ({
  detailMock: vi.fn(),
  featureFlagEnabledMock: vi.fn(),
}));

vi.mock("@repo/app/agents/hooks/use-agent-component-detail", () => ({
  useAgentComponentDetail: detailMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagEnabledOptional: (flag: string) => featureFlagEnabledMock(flag),
}));

vi.mock("@repo/app/agents/components/workspace/agent-detail", () => ({
  AgentDetail: () => <div data-testid="agent-detail" />,
}));

vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => <div data-testid="opt-panel" />,
}));

import {
  activeDetailTitleKey,
  buildBreadcrumbs,
} from "../../../navigation/breadcrumb-model";
import {
  DetailTitleProvider,
  resolveDetailTitle,
  resolveDetailTitleSettled,
  useDetailTitle,
} from "../../../navigation/detail-title-context";
import { NavId } from "../../../navigation/route-table";
import { AgentDetailView } from "../agent-detail-view";

const PARITY = AGENT_BREADCRUMB_HONESTY_PARITY;
const TOPBAR_TRAIL = "topbar-trail";
const NO_CRUMB = "";
const TRAIL_SEPARATOR = " / ";
const AGENTS_LIST_HREF = "/agents";
const AGENTS_PARENT_CRUMB = "Agents";

function TopbarCrumbProbe() {
  const published = useDetailTitle();
  const activeKey = activeDetailTitleKey(null, null, PARITY.hashSlug);
  const crumbs = buildBreadcrumbs({
    agentsListHref: AGENTS_LIST_HREF,
    branchBackHref: AGENTS_LIST_HREF,
    branchBackLabel: BranchBackLabel.Branches,
    detailAgentSlug: PARITY.hashSlug,
    detailBranchId: null,
    detailSessionId: null,
    detailTitle: resolveDetailTitle(published, activeKey),
    detailTitleSettled: resolveDetailTitleSettled(published, activeKey),
    navId: NavId.Agents,
    sessionsListHref: AGENTS_LIST_HREF,
  });
  return (
    <span data-testid={TOPBAR_TRAIL}>
      {crumbs.map((crumb) => crumb.label).join(TRAIL_SEPARATOR)}
    </span>
  );
}

function desktopTrailUnder(honestyFlag: boolean): string[] {
  featureFlagEnabledMock.mockImplementation(
    (flag: string) => flag === PARITY.flagKey && honestyFlag
  );

  const { unmount } = render(
    <DetailTitleProvider>
      <AgentDetailView agentSlug={PARITY.hashSlug} backHref="#/agents" />
      <TopbarCrumbProbe />
    </DetailTitleProvider>
  );
  const trail = (screen.getByTestId(TOPBAR_TRAIL).textContent ?? NO_CRUMB)
    .split(TRAIL_SEPARATOR)
    .filter((label) => label !== NO_CRUMB);
  unmount();
  return trail;
}

function desktopCrumbUnder(honestyFlag: boolean): string {
  return desktopTrailUnder(honestyFlag).at(-1) ?? NO_CRUMB;
}

describe("ISS-6643: agent detail breadcrumb honesty, desktop vs web", () => {
  beforeEach(() => {
    featureFlagEnabledMock.mockReset();
    detailMock.mockReset();
    detailMock.mockReturnValue({
      data: makeDetail({
        name: PARITY.componentName,
        slug: PARITY.hashSlug,
      }) satisfies AgentComponentDetail,
      isLoading: false,
      isError: false,
    });
  });

  it("renders the resolved name as the Topbar's trailing crumb with the honesty flag pinned OFF, where web shows the neutral fallback", () => {
    const crumb = desktopCrumbUnder(false);

    expect(crumb).toBe(PARITY.flagOff.desktop);
    expect(crumb).not.toBe(PARITY.flagOff.web);
  });

  it("renders the same crumb with the flag pinned ON — the desktop crumb never reads the honesty flag", () => {
    const off = desktopCrumbUnder(false);
    const on = desktopCrumbUnder(true);

    expect(on).toBe(PARITY.flagOn.desktop);
    expect(on).toBe(off);
  });

  it("puts the name in the Topbar's name slot, behind the Agents parent segment", () => {
    expect(desktopTrailUnder(false)).toEqual([
      AGENTS_PARENT_CRUMB,
      PARITY.flagOff.desktop,
    ]);
  });
});
