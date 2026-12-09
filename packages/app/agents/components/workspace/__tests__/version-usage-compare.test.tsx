import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type {
  AgentComponentVersionUsage,
  AgentComponentVersionUsageResponse,
} from "@repo/api/src/types/agent-component-version-usage";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import { EMPTY_VERSION_SPEND } from "@repo/api/src/utils/version-spend";
import { NO_COMPARISON_CHIP_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import { AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import {
  VERSION_COMPARE_DIRECTION_WORD,
  VERSION_COMPARE_NO_CHANGE_LABEL,
  VersionCompareDirection,
} from "../../../lib/version-usage-compare";
import { AgentDetail } from "../agent-detail";
import {
  CURRENT_HASH,
  MEASURED_ATTRIBUTION,
  makeDetail,
  OLDER_HASH,
  PANEL_HEADING,
  renderDetail,
  revision,
} from "./version-usage-fixtures";

const COMPARE_TOGGLE = "Compare the selected revision with another";
const CHANGE_COLUMN = "Change";
const BASELINE_SELECT = "Revision to compare against";
const BASELINE_TRIGGER_PREFIX = /^vs/;
const DIRECTION_UP = /\bup\b/;
const DIRECTION_DOWN = /\bdown\b/;
const MERGED_PRS_ROW = /Merged PRs/;
const DIRECTION_UNCHANGED = new RegExp(
  `\\b${VERSION_COMPARE_DIRECTION_WORD[VersionCompareDirection.Unchanged]}\\b`
);
const INVOCATIONS_ROW = /Invocations/;
const BOUNDED_CAVEAT = /approximate rather than exact/;
const CANDIDATE_ABSENT_REASON = /This revision has no measured/;
const FAMILY_RESTATEMENT_ALONE =
  /^The cards above total 76 invocations across 5 sessions, for every revision\.$/;

function usageEntry(
  hash: string,
  overrides: Partial<AgentComponentVersionUsage>
): AgentComponentVersionUsage {
  return {
    hash,
    invocations: null,
    sessions: null,
    locPerDollar: null,
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...EMPTY_VERSION_SPEND,
    ...overrides,
  };
}

function pairSource(
  byHash: Record<string, Partial<AgentComponentVersionUsage>>
) {
  return (_slug: string, hashes: readonly string[]) =>
    Promise.resolve<AgentComponentVersionUsageResponse>({
      entries: hashes.map((hash) => usageEntry(hash, byHash[hash] ?? {})),
      attribution: MEASURED_ATTRIBUTION,
    });
}

const RISING_AND_FALLING = pairSource({
  [CURRENT_HASH]: { invocations: 50, sessions: 8, mergedPrs: 4 },
  [OLDER_HASH]: { invocations: 40, sessions: 10, mergedPrs: 4 },
});

async function openCompare() {
  const toggle = await screen.findByRole("button", { name: COMPARE_TOGGLE });
  await userEvent.click(toggle);
  return toggle;
}

describe("version compare — a FAILED read", () => {
  it("does not promise two columns and a change that are not there", async () => {
    render(
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY]}
      >
        <AgentComponentsDataSourceProvider
          dataSource={{
            scope: "test-version-compare-error",
            honorsDateWindow: false,
            list: () => Promise.reject(new Error("unused")),
            detail: () => Promise.resolve(makeDetail()),
            versionUsage: () => Promise.reject(new Error("read failed")),
          }}
        >
          <AgentDetail
            backHref="/acme/agents"
            slug="skill::version-usage-fixture"
          />
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "Couldn't load this version's usage. Refresh to try again."
    );
    expect(within(panel).queryByText(CHANGE_COLUMN)).toBeNull();
    expect(
      within(panel).getByText(FAMILY_RESTATEMENT_ALONE)
    ).toBeInTheDocument();
  });
});

describe("version compare — the gate and its precondition", () => {
  it("flag OFF: no compare affordance at all", async () => {
    renderDetail({ detail: makeDetail(), source: RISING_AND_FALLING }, false);

    await screen.findByText("Definition");
    expect(
      screen.queryByRole("button", { name: COMPARE_TOGGLE })
    ).not.toBeInTheDocument();
  });

  it("flag ON: offers the compare when a second revision exists", async () => {
    renderDetail({ detail: makeDetail(), source: RISING_AND_FALLING });

    await screen.findByText(PANEL_HEADING);
    const toggle = await screen.findByRole("button", {
      name: COMPARE_TOGGLE,
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("offers no compare when the history holds ONE revision", async () => {
    renderDetail({
      detail: makeDetail({ versions: [revision(CURRENT_HASH, true)] }),
      source: RISING_AND_FALLING,
    });

    await screen.findByText(PANEL_HEADING);
    expect(
      screen.queryByRole("button", { name: COMPARE_TOGGLE })
    ).not.toBeInTheDocument();
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(within(panel).getByText("Invocations")).toBeInTheDocument();
  });
});

describe("version compare — the read it drives", () => {
  it("asks the producer for BOTH versions, candidate first", async () => {
    const spy = vi.fn(RISING_AND_FALLING);
    const detail = makeDetail();
    render(
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY]}
      >
        <AgentComponentsDataSourceProvider
          dataSource={{
            scope: "test-version-compare-call-shape",
            honorsDateWindow: false,
            list: () => Promise.reject(new Error("unused")),
            detail: () => Promise.resolve(detail),
            versionUsage: spy,
          }}
        >
          <AgentDetail backHref="/acme/agents" slug={detail.slug} />
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await screen.findByText(PANEL_HEADING);
    expect(spy).toHaveBeenCalledWith(detail.slug, [CURRENT_HASH]);

    await openCompare();

    await vi.waitFor(() =>
      expect(spy).toHaveBeenCalledWith(detail.slug, [CURRENT_HASH, OLDER_HASH])
    );
  });
});

describe("version compare — what the table states", () => {
  it("renders each revision's OWN figures and the change between them", async () => {
    renderDetail({ detail: makeDetail(), source: RISING_AND_FALLING });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("50")).toBeInTheDocument();
    expect(within(panel).getByText("40")).toBeInTheDocument();
    expect(
      within(panel).getByRole("columnheader", { name: CHANGE_COLUMN })
    ).toBeInTheDocument();
    expect(within(panel).getByText("+25%")).toBeInTheDocument();
  });

  it("states the direction in WORDS, never in hue alone", async () => {
    renderDetail({ detail: makeDetail(), source: RISING_AND_FALLING });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText(DIRECTION_UP)).toBeInTheDocument();
    expect(within(panel).getByText(DIRECTION_DOWN)).toBeInTheDocument();
  });

  it("a GENUINE zero change reads as No change, not as no comparison", async () => {
    renderDetail({ detail: makeDetail(), source: RISING_AND_FALLING });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    await within(panel).findByText(VERSION_COMPARE_NO_CHANGE_LABEL);
    const row = within(panel).getByRole("row", { name: MERGED_PRS_ROW });
    expect(
      within(row).getByText(VERSION_COMPARE_NO_CHANGE_LABEL)
    ).toBeInTheDocument();
    expect(
      within(row).queryByText(NO_COMPARISON_CHIP_LABEL)
    ).not.toBeInTheDocument();
    expect(
      within(row).queryByText(DIRECTION_UNCHANGED)
    ).not.toBeInTheDocument();
  });

  it("numbers the baseline column and the baseline selector off ONE base", async () => {
    renderDetail({
      detail: makeDetail({
        versions: [
          revision(CURRENT_HASH, true),
          revision(OLDER_HASH, false),
          {
            ...revision("dddddddd4444", false),
            hash: {} as unknown as string,
          },
        ],
      }),
      source: RISING_AND_FALLING,
    });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    const selectorLabel = within(panel).getByRole("combobox", {
      name: BASELINE_SELECT,
    }).textContent;
    const revisionName = selectorLabel
      ?.split(" · ")[0]
      ?.replace(BASELINE_TRIGGER_PREFIX, "");
    expect(revisionName).toBeTruthy();
    expect(
      within(panel).getByRole("columnheader", {
        name: revisionName as string,
      })
    ).toBeInTheDocument();
  });

  it("publishes the delta when an operand is a FLOOR, with the shortfall stated", async () => {
    renderDetail({
      detail: makeDetail(),
      source: pairSource({
        [CURRENT_HASH]: { invocations: 50, sessions: 8, truncated: true },
        [OLDER_HASH]: { invocations: 40, sessions: 10 },
      }),
    });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("+25%")).toBeInTheDocument();
    expect(within(panel).getByText(BOUNDED_CAVEAT)).toBeInTheDocument();
    const row = within(panel).getByRole("row", { name: INVOCATIONS_ROW });
    expect(within(row).getByText("approx.")).toBeInTheDocument();
    expect(
      within(row).queryByText(NO_COMPARISON_CHIP_LABEL)
    ).not.toBeInTheDocument();
  });

  it("withholds only the delta an ABSENT operand blocks, and names the reason", async () => {
    renderDetail({
      detail: makeDetail({ kind: AgentComponentKind.Subagent }),
      source: pairSource({
        [CURRENT_HASH]: { invocations: 50, sessions: 8, locPerDollar: null },
        [OLDER_HASH]: { invocations: 40, sessions: 10, locPerDollar: 8 },
      }),
    });
    await screen.findByText(PANEL_HEADING);
    await openCompare();

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(
      await within(panel).findByText(CANDIDATE_ABSENT_REASON)
    ).toBeInTheDocument();
    expect(within(panel).getByText("+25%")).toBeInTheDocument();
    expect(within(panel).getByText("8.00")).toBeInTheDocument();
  });
});
