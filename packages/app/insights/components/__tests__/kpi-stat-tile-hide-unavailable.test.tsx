import type { KpiStat } from "@repo/api/src/types/insights";
import { KpiFormat } from "@repo/api/src/types/insights";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { KpiMetricTile } from "../kpi-stat-tile";

const TILE_ID = "kpi:merged";
const CATALOG_TITLE = "Merged PRs";
const PRODUCER_LABEL = "PRs merged";
const CONNECT_GITHUB = "Connect GitHub";
const OVERLAY_CONTROL = "Metric details";

describe("KpiMetricTile hiding unavailable values", () => {
  it("renders nothing at all for a settled-absent value", () => {
    const { container } = renderTile({
      kpi: makeKpi({ value: null }),
    });

    expect(screen.queryByText(CATALOG_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: OVERLAY_CONTROL })
    ).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps a real zero", () => {
    renderTile({ kpi: makeKpi({ value: 0 }) });

    expect(screen.getByText(CATALOG_TITLE)).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).not.toBeInTheDocument();
  });

  it("keeps a non-finite value visible, unlike a null one", () => {
    renderTile({ kpi: makeKpi({ value: Number.NaN }) });

    expect(screen.getByText(CATALOG_TITLE)).toBeInTheDocument();
  });

  it("keeps an infinite value visible too", () => {
    renderTile({
      kpi: makeKpi({ value: Number.POSITIVE_INFINITY }),
    });

    expect(screen.getByText(CATALOG_TITLE)).toBeInTheDocument();
  });

  it("keeps a gated tile whose ask the reader can act on", () => {
    renderTile({
      availabilityDetail: <button type="button">{CONNECT_GITHUB}</button>,
      kpi: makeKpi({ value: null }),
    });

    expect(screen.getByText(CATALOG_TITLE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: CONNECT_GITHUB })
    ).toBeInTheDocument();
  });

  it("keeps a gated tile that has no KPI at all", () => {
    renderTile({
      availabilityDetail: <button type="button">{CONNECT_GITHUB}</button>,
      kpi: undefined,
    });

    expect(screen.getByText(CATALOG_TITLE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: CONNECT_GITHUB })
    ).toBeInTheDocument();
  });
});

function makeKpi(overrides: Partial<KpiStat> = {}): KpiStat {
  return {
    deltaPct: null,
    format: KpiFormat.Number,
    key: "merged",
    label: PRODUCER_LABEL,
    sub: "pull requests",
    value: 128,
    ...overrides,
  };
}

function renderTile({
  kpi,
  availabilityDetail,
}: {
  kpi: KpiStat | undefined;
  availabilityDetail?: ReactNode;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <KpiMetricTile
        availabilityDetail={availabilityDetail}
        kpi={kpi}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId={TILE_ID}
        title={CATALOG_TITLE}
      />
    </FeatureFlagAdapterProvider>
  );
}
