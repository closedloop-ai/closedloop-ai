import {
  AgentComponentKind,
  type ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { SESSION_LEVEL_ATTRIBUTION_CAVEAT } from "@repo/app/agents/lib/session-level-attribution-copy";
import { SAMPLED_LOC_PER_DOLLAR_CAVEAT } from "@repo/app/agents/lib/version-usage-view";
import { AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AgentDetail } from "../agent-detail";
import { VersionUsagePanel } from "../version-usage-panel";
import {
  CURRENT_HASH,
  MEASURED_ATTRIBUTION,
  makeDetail,
  OLDER_HASH,
  PANEL_HEADING,
  renderDetail,
  revision,
  testSource,
  versionUsage,
} from "./version-usage-fixtures";

const INVOCATIONS_ROW_LABEL = "Invocations";
const FAMILY_RESTATEMENT = /76 invocations across 5 sessions/;
const UNVERSIONED_LEAD = /69 of this component's invocations/;
const UNVERSIONED_SESSIONS = /seen across 2 sessions/;
const VERSIONED_REMAINDER = /remaining 7 named a version/;
const SAMPLED_CAVEAT = /do not add up to the totals above/;
const VERSIONED_FURTHER = /further 7\+ named a version/;
const UNVERSIONED_PHRASE = /recorded no version at all/;
const FLOOR_PHRASE = /69\+ of this component's invocations/;
const UNCOMPUTABLE_PHRASE = /couldn't work out how much/;
const FAMILY_INVOCATIONS_ONLY = /total 76 invocations, for every revision/;
const FAMILY_RESTATEMENT_WHOLE =
  /^The cards above total 76 invocations across 5 sessions, for every revision\. The figures below are one revision's own share of that\.$/;
const READ_FAILED_PHRASE = /Couldn't load this version's usage/;
describe("VersionUsagePanel — per-version drill-down (ISS-10467)", () => {
  it("flag OFF: no drill-down affordance at all", async () => {
    renderDetail({ detail: makeDetail() }, false);

    await screen.findByText("Definition");
    expect(screen.queryByText(PANEL_HEADING)).not.toBeInTheDocument();
  });

  it("flag ON: renders the selected version's own figures beside the family total", async () => {
    renderDetail({ detail: makeDetail() });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(FAMILY_RESTATEMENT)).toBeInTheDocument();
    expect(await screen.findByText("6")).toBeInTheDocument();
  });

  it("a MEASURED ZERO renders as 0, not as a dash", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(0, 0, MEASURED_ATTRIBUTION),
    });

    await screen.findByText(PANEL_HEADING);
    const zeros = await screen.findAllByText("0");
    expect(zeros.length).toBeGreaterThan(0);
  });

  it("a NOT-COMPUTED figure renders as a dash, not as 0", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(null, null, MEASURED_ATTRIBUTION),
    });

    await screen.findByText(PANEL_HEADING);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect((await screen.findAllByText("—")).length).toBeGreaterThan(0);
  });

  it("states what it does with usage that names NO version", async () => {
    renderDetail({ detail: makeDetail() });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(UNVERSIONED_LEAD)).toBeInTheDocument();
    expect(screen.getByText(UNVERSIONED_PHRASE)).toBeInTheDocument();
    expect(screen.getByText(UNVERSIONED_SESSIONS)).toBeInTheDocument();
    expect(screen.getByText(VERSIONED_REMAINDER)).toBeInTheDocument();
  });

  it("a bounded partition is disclosed as a floor, not stated as a total", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, { ...MEASURED_ATTRIBUTION, truncated: true }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(FLOOR_PHRASE)).toBeInTheDocument();
  });

  it("an UNCOMPUTABLE partition says so, instead of claiming 0 unattributed", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, {
        unversioned: { invocations: null, sessions: null },
        versioned: { invocations: null, sessions: null },
        truncated: false,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(UNCOMPUTABLE_PHRASE)).toBeInTheDocument();
    expect(screen.queryByText(UNVERSIONED_PHRASE)).toBeNull();
  });

  it("a source that cannot scope by version says so rather than showing zeroes", async () => {
    renderDetail({ detail: makeDetail(), supportsVersionUsage: false });

    await screen.findByText(PANEL_HEADING);
    expect(
      await screen.findByText("Per-version usage unavailable here")
    ).toBeInTheDocument();
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(within(panel).queryByText(INVOCATIONS_ROW_LABEL)).toBeNull();
  });

  it("hides LOC / $ for a kind whose headline hides it, never claiming more than the total", async () => {
    renderDetail({ detail: makeDetail() });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(within(panel).queryByText(LOC_PER_DOLLAR_LABEL)).toBeNull();
    expect(within(panel).getByText(INVOCATIONS_ROW_LABEL)).toBeInTheDocument();
  });

  it("shows LOC / $ for a verifiable kind, matching that headline", async () => {
    renderDetail({
      detail: makeDetail({ kind: AgentComponentKind.Subagent }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(within(panel).getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
  });

  it("a FAILED read is named, not silently dimmed", async () => {
    render(
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY]}
      >
        <AgentComponentsDataSourceProvider
          dataSource={{
            scope: "test-version-usage-error",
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
    expect(await screen.findByRole("alert")).toHaveTextContent(
      READ_FAILED_PHRASE
    );
    expect(screen.queryByText(UNCOMPUTABLE_PHRASE)).toBeNull();
  });

  it("requests exactly the selected version from the source", async () => {
    const spy = vi.fn(() =>
      Promise.resolve(versionUsage(6, 2, MEASURED_ATTRIBUTION))
    );
    const detail = makeDetail();
    render(
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY]}
      >
        <AgentComponentsDataSourceProvider
          dataSource={{
            scope: "test-version-usage-call-shape",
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
  });

  it("renders the SELECTED revision's own numbers, not another revision's", async () => {
    const byHash = new Map([
      [CURRENT_HASH, { invocations: 6, sessions: 2 }],
      [OLDER_HASH, { invocations: 41, sessions: 17 }],
    ]);
    const detail = makeDetail();
    renderDetail({
      detail,
      source: (_slug, hashes) => {
        const figures = byHash.get(hashes[0] ?? "");
        return Promise.resolve(
          versionUsage(
            figures?.invocations ?? null,
            figures?.sessions ?? null,
            MEASURED_ATTRIBUTION
          )
        );
      },
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("6")).toBeInTheDocument();
    expect(within(panel).getByText("2")).toBeInTheDocument();
    expect(within(panel).queryByText("41")).toBeNull();
    expect(within(panel).queryByText("17")).toBeNull();
  });

  it("does not collide with the Definition panel's reconciliation slot", async () => {
    const errors: string[] = [];
    const spy = vi
      .spyOn(console, "error")
      .mockImplementation((...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      });
    try {
      renderDetail({ detail: makeDetail() });
      await screen.findByText(PANEL_HEADING);
      expect(screen.getByText("Definition")).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
    expect(errors.filter((line) => DUPLICATE_KEY.test(line))).toEqual([]);
  });

  it("marks a BOUNDED entry's counts as floors, not as exact totals", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, { truncated: true }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("6+")).toBeInTheDocument();
    expect(within(panel).getByText("2+")).toBeInTheDocument();
    expect(within(panel).queryByText("6")).toBeNull();
    expect(within(panel).queryByText("2")).toBeNull();
  });

  it("marks Merged PRs a floor on its OWN declared cap, leaving the entry exact", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        mergedPrs: 4,
        mergedPrsTruncated: true,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("4+")).toBeInTheDocument();
    expect(within(panel).getByText("6")).toBeInTheDocument();
  });

  it("finishes the family restatement instead of trailing off mid-sentence", async () => {
    renderDetail({ detail: makeDetail() });

    await screen.findByText(PANEL_HEADING);
    expect(
      await screen.findByText(FAMILY_RESTATEMENT_WHOLE)
    ).toBeInTheDocument();
  });

  it("states a family figure it HAS when the other is not computable", async () => {
    renderDetail({ detail: makeDetail({ sessions: null }) });

    await screen.findByText(PANEL_HEADING);
    expect(
      await screen.findByText(FAMILY_INVOCATIONS_ONLY)
    ).toBeInTheDocument();
    expect(screen.queryByText(FAMILY_RESTATEMENT)).toBeNull();
  });

  it("falls back to a live revision when the held selection leaves the history", async () => {
    const REPLACED_HASH = "cccccccc3333";
    const byHash = new Map([
      [CURRENT_HASH, { invocations: 6, sessions: 2 }],
      [REPLACED_HASH, { invocations: 33, sessions: 11 }],
    ]);
    const source = (_slug: string, hashes: readonly string[]) => {
      const figures = byHash.get(hashes[0] ?? "");
      return Promise.resolve(
        versionUsage(
          figures?.invocations ?? null,
          figures?.sessions ?? null,
          MEASURED_ATTRIBUTION
        )
      );
    };
    const detail = makeDetail();
    const panelTree = (versions: readonly ComponentVersion[]) => (
      <AppCoreStoryProviders
        enabledFlags={[AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY]}
      >
        <AgentComponentsDataSourceProvider
          dataSource={testSource({ detail, source })}
        >
          <VersionUsagePanel
            familyInvocations={76}
            familySessions={5}
            kind={detail.kind}
            slug={detail.slug}
            versions={versions}
          />
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    const { rerender } = render(panelTree(detail.versions));

    const before = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(before).findByText("6")).toBeInTheDocument();

    rerender(
      panelTree([revision(REPLACED_HASH, true), revision(OLDER_HASH, false)])
    );

    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("33")).toBeInTheDocument();
    expect(await within(panel).findByText("11")).toBeInTheDocument();
  });

  it("says a shown LOC / $ came from a sample when the cohort was bounded", async () => {
    renderDetail({
      detail: makeDetail({ kind: AgentComponentKind.Subagent }),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        locPerDollar: 240,
        mergedPrsTruncated: true,
        truncated: false,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(
      await screen.findByText(SAMPLED_LOC_PER_DOLLAR_CAVEAT)
    ).toBeInTheDocument();
  });

  it("stays silent about sampling when the cohort declared no cap", async () => {
    renderDetail({
      detail: makeDetail({ kind: AgentComponentKind.Subagent }),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        locPerDollar: 240,
        mergedPrsTruncated: false,
        truncated: false,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(
      within(screen.getByRole("region", { name: PANEL_HEADING })).getByText(
        LOC_PER_DOLLAR_LABEL
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(SAMPLED_LOC_PER_DOLLAR_CAVEAT)).toBeNull();
  });

  it("reports no figures for a revision nobody could select", async () => {
    renderDetail({
      detail: makeDetail({
        versions: [{ ...revision(CURRENT_HASH, true), hash: "" }],
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(
      await within(panel).findByText("No revision to break down")
    ).toBeInTheDocument();
    expect(within(panel).queryByText(INVOCATIONS_ROW_LABEL)).toBeNull();
  });

  it("a bounded partition drops the subtraction claim instead of the figures", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, { ...MEASURED_ATTRIBUTION, truncated: true }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(SAMPLED_CAVEAT)).toBeInTheDocument();
    expect(screen.getByText(VERSIONED_FURTHER)).toBeInTheDocument();
    expect(screen.queryByText(VERSIONED_REMAINDER)).toBeNull();
  });

  it("states the slice figure it HAS when the other half is not computable", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, {
        unversioned: { invocations: 69, sessions: null },
        versioned: { invocations: 7, sessions: 3 },
        truncated: false,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    expect(await screen.findByText(UNVERSIONED_LEAD)).toBeInTheDocument();
    expect(screen.queryByText(UNCOMPUTABLE_PHRASE)).toBeNull();
  });

  it("breaks token and cost down PER VERSION for a skill, the kind the ruling names", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        totalTokens: 1_250_000,
        estimatedCostUsd: 41.5,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(
      await within(panel).findByText(TOTAL_TOKENS_LABEL)
    ).toBeInTheDocument();
    expect(
      within(panel).getByText(TOTAL_ESTIMATED_COST_LABEL)
    ).toBeInTheDocument();
    expect(within(panel).getByText("1.25M")).toBeInTheDocument();
    expect(within(panel).getByText("$41.50")).toBeInTheDocument();
    expect(
      screen.getByText(SESSION_LEVEL_ATTRIBUTION_CAVEAT)
    ).toBeInTheDocument();
  });

  it("an UNMEASURED revision dashes its spend rows instead of printing $0.00", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(
      await within(panel).findByText(TOTAL_TOKENS_LABEL)
    ).toBeInTheDocument();
    expect(
      within(panel).getByText(TOTAL_ESTIMATED_COST_LABEL)
    ).toBeInTheDocument();
    expect(within(panel).queryByText("$0.00")).toBeNull();
    expect(within(panel).queryByText("$0")).toBeNull();
    expect(within(panel).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(SESSION_LEVEL_ATTRIBUTION_CAVEAT)).toBeNull();
  });

  it("a MEASURED $0 revision renders $0.00, which is not the unmeasured dash", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        totalTokens: 0,
        estimatedCostUsd: 0,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("$0.00")).toBeInTheDocument();
  });

  it("marks a PARTIALLY covered spend figure as a floor, not as a total", async () => {
    renderDetail({
      detail: makeDetail(),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        totalTokens: 900,
        totalTokensPartial: true,
        estimatedCostUsd: 12,
        estimatedCostPartial: true,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(await within(panel).findByText("900+")).toBeInTheDocument();
    expect(within(panel).getByText("$12.00+")).toBeInTheDocument();
  });

  it("omits the session-level caveat for the kind whose attribution is reliable", async () => {
    renderDetail({
      detail: makeDetail({ kind: AgentComponentKind.Subagent }),
      usage: versionUsage(6, 2, MEASURED_ATTRIBUTION, {
        totalTokens: 1000,
        estimatedCostUsd: 9,
      }),
    });

    await screen.findByText(PANEL_HEADING);
    const panel = screen.getByRole("region", { name: PANEL_HEADING });
    expect(
      within(panel).getByText(TOTAL_ESTIMATED_COST_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText(SESSION_LEVEL_ATTRIBUTION_CAVEAT)).toBeNull();
  });
});

const DUPLICATE_KEY = /two children with the same key/i;
