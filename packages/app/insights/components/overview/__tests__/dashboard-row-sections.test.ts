import type { InsightsSection } from "@repo/api/src/types/insights";
import { InsightsSection as InsightsSectionValues } from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import type { InsightsSectionData } from "../../tile-content";
import {
  DashboardRowState,
  isRowFailed,
  isRowLoading,
  isRowStale,
  ROW_SECTIONS,
  recentSessionsAnchorRow,
  resolveDashboardRowState,
  visibleDashboardRows,
} from "../dashboard-row-sections";
import {
  DASHBOARD_ROWS,
  type DashboardRow,
  DashboardRowTour,
} from "../dashboard-tiles";

const ALL_SETTLED: Record<InsightsSection, boolean> = {
  [InsightsSectionValues.Delivery]: false,
  [InsightsSectionValues.Utilization]: false,
  [InsightsSectionValues.Agents]: false,
};

const MODELS_ROW: DashboardRow = { tour: "models", tileIds: [] };

describe("isRowLoading", () => {
  it("reports a settled row as loaded, and the same row as loading while its section is in flight", () => {
    expect(isRowLoading(MODELS_ROW, ALL_SETTLED)).toBe(false);
    expect(
      isRowLoading(MODELS_ROW, {
        ...ALL_SETTLED,
        [InsightsSectionValues.Agents]: true,
      })
    ).toBe(true);
  });

  it("keeps a row loading when its section is missing from the loading map", () => {
    const missingAgents = {
      [InsightsSectionValues.Delivery]: false,
      [InsightsSectionValues.Utilization]: false,
    } as Record<InsightsSection, boolean>;

    expect(isRowLoading(MODELS_ROW, missingAgents)).toBe(true);
    expect(isRowLoading({ tour: "prs", tileIds: [] }, missingAgents)).toBe(
      false
    );
  });

  it("keeps an unrecognised row loading instead of throwing", () => {
    const unknownRow = {
      tour: "not-a-real-row",
      tileIds: [],
    } as unknown as DashboardRow;

    expect(() => isRowLoading(unknownRow, ALL_SETTLED)).not.toThrow();
    expect(isRowLoading(unknownRow, ALL_SETTLED)).toBe(true);
  });
});

describe("isRowFailed", () => {
  const NONE_FAILED: Record<InsightsSection, boolean> = {
    [InsightsSectionValues.Delivery]: false,
    [InsightsSectionValues.Utilization]: false,
    [InsightsSectionValues.Agents]: false,
  };

  it("reports a row failed only when a section it reads from failed", () => {
    expect(isRowFailed(MODELS_ROW, NONE_FAILED)).toBe(false);
    expect(
      isRowFailed(MODELS_ROW, {
        ...NONE_FAILED,
        [InsightsSectionValues.Agents]: true,
      })
    ).toBe(true);
  });

  it("leaves rows that read from a healthy section alone", () => {
    const agentsFailed = {
      ...NONE_FAILED,
      [InsightsSectionValues.Agents]: true,
    };

    expect(isRowFailed({ tour: "prs", tileIds: [] }, agentsFailed)).toBe(false);
    expect(isRowFailed(MODELS_ROW, agentsFailed)).toBe(true);
  });

  it("does not call an unrecognised row failed, leaving it to the loading backstop", () => {
    const unknownRow = {
      tour: "not-a-real-row",
      tileIds: [],
    } as unknown as DashboardRow;

    expect(() => isRowFailed(unknownRow, NONE_FAILED)).not.toThrow();
    expect(isRowFailed(unknownRow, NONE_FAILED)).toBe(false);
    expect(isRowLoading(unknownRow, ALL_SETTLED)).toBe(true);
  });

  it("reads an absent entry as not-failed rather than failed", () => {
    const missingAgents = {
      [InsightsSectionValues.Delivery]: false,
      [InsightsSectionValues.Utilization]: false,
    } as Record<InsightsSection, boolean>;

    expect(isRowFailed(MODELS_ROW, missingAgents)).toBe(false);
  });
});

describe("resolveDashboardRowState", () => {
  const NONE: Record<InsightsSection, boolean> = {
    [InsightsSectionValues.Delivery]: false,
    [InsightsSectionValues.Utilization]: false,
    [InsightsSectionValues.Agents]: false,
  };

  it("ranks a failed section above a loading one for the same row", () => {
    const loadingAndFailed = {
      ...NONE,
      [InsightsSectionValues.Agents]: true,
    };

    expect(
      resolveDashboardRowState(MODELS_ROW, loadingAndFailed, loadingAndFailed)
    ).toBe(DashboardRowState.Failed);
  });

  it("names each of the three branches from the inputs that produce it", () => {
    const agentsPending = {
      ...NONE,
      [InsightsSectionValues.Agents]: true,
    };

    expect(resolveDashboardRowState(MODELS_ROW, NONE, NONE)).toBe(
      DashboardRowState.Ready
    );
    expect(resolveDashboardRowState(MODELS_ROW, agentsPending, NONE)).toBe(
      DashboardRowState.Loading
    );
    expect(resolveDashboardRowState(MODELS_ROW, NONE, agentsPending)).toBe(
      DashboardRowState.Failed
    );
  });
});

describe("isRowStale", () => {
  it("reports a current row as current, and the same row as stale while its section answers for the previous key", () => {
    expect(isRowStale(MODELS_ROW, ALL_SETTLED)).toBe(false);
    expect(
      isRowStale(MODELS_ROW, {
        ...ALL_SETTLED,
        [InsightsSectionValues.Agents]: true,
      })
    ).toBe(true);
  });

  it("is independent of isRowLoading for the same input", () => {
    const agentsServingPreviousKey = {
      ...ALL_SETTLED,
      [InsightsSectionValues.Agents]: true,
    };

    expect(isRowLoading(MODELS_ROW, ALL_SETTLED)).toBe(false);
    expect(isRowStale(MODELS_ROW, agentsServingPreviousKey)).toBe(true);
  });

  it("marks only the rows that read from the stale section", () => {
    const agentsStale = {
      ...ALL_SETTLED,
      [InsightsSectionValues.Agents]: true,
    };

    expect(isRowStale(MODELS_ROW, agentsStale)).toBe(true);
    expect(isRowStale({ tour: "prs", tileIds: [] }, agentsStale)).toBe(false);
  });

  it("treats a section missing from the map as current, the OPPOSITE of isRowLoading", () => {
    const missingAgents = {
      [InsightsSectionValues.Delivery]: false,
      [InsightsSectionValues.Utilization]: false,
    } as Record<InsightsSection, boolean>;

    expect(isRowStale(MODELS_ROW, missingAgents)).toBe(false);
    expect(
      isRowStale(MODELS_ROW, {
        ...missingAgents,
        [InsightsSectionValues.Agents]: true,
      })
    ).toBe(true);
    expect(isRowLoading(MODELS_ROW, missingAgents)).toBe(true);
  });

  it("treats an unrecognised row as current instead of throwing", () => {
    const unknownRow = {
      tour: "not-a-real-row",
      tileIds: [],
    } as unknown as DashboardRow;

    expect(() => isRowStale(unknownRow, ALL_SETTLED)).not.toThrow();
    expect(isRowStale(unknownRow, ALL_SETTLED)).toBe(false);
  });
});

describe("ROW_SECTIONS", () => {
  it("declares dependencies for every dashboard row, dropping none", () => {
    const declared = Object.keys(ROW_SECTIONS).sort();
    const rendered = DASHBOARD_ROWS.map((row) => row.tour).sort();

    expect(declared).toEqual(rendered);
  });

  it("declares only real insights sections", () => {
    const known = new Set<string>(Object.values(InsightsSectionValues));
    const used = new Set(Object.values(ROW_SECTIONS).flat());

    expect([...used].filter((section) => !known.has(section))).toEqual([]);
  });
});

const EMPTY_SERIES = { series: [], points: [] };

type ChartsBySection = {
  [InsightsSectionValues.Utilization]: Record<string, unknown>;
  [InsightsSectionValues.Agents]: Record<string, unknown>;
};

function sectionsWith(charts: ChartsBySection): InsightsSectionData {
  return {
    [InsightsSectionValues.Delivery]: { kpis: [], charts: {} },
    [InsightsSectionValues.Utilization]: {
      kpis: [],
      charts: charts[InsightsSectionValues.Utilization],
    },
    [InsightsSectionValues.Agents]: {
      kpis: [],
      charts: charts[InsightsSectionValues.Agents],
    },
  } as unknown as InsightsSectionData;
}

function allCharts(): ChartsBySection {
  return {
    [InsightsSectionValues.Utilization]: {
      activityHeatmap: { days: [], cells: [] },
    },
    [InsightsSectionValues.Agents]: {
      autonomyTrend: EMPTY_SERIES,
      frustrationTrend: EMPTY_SERIES,
    },
  };
}

const ALL_DATA = sectionsWith(allCharts());
const NO_DATA = sectionsWith({
  [InsightsSectionValues.Utilization]: {},
  [InsightsSectionValues.Agents]: {},
});

const EVERY_ROW = [
  DashboardRowTour.Stats,
  DashboardRowTour.Activity,
  DashboardRowTour.Models,
  DashboardRowTour.Autonomy,
  DashboardRowTour.Frustration,
  DashboardRowTour.Prs,
  DashboardRowTour.Distribution,
];

const DATA_CONDITIONAL_ROWS = [
  [
    DashboardRowTour.Activity,
    InsightsSectionValues.Utilization,
    "activityHeatmap",
  ],
  [DashboardRowTour.Autonomy, InsightsSectionValues.Agents, "autonomyTrend"],
  [
    DashboardRowTour.Frustration,
    InsightsSectionValues.Agents,
    "frustrationTrend",
  ],
] as const;

function tours(
  sections: InsightsSectionData,
  sectionLoading: Record<InsightsSection, boolean> = ALL_SETTLED
): string[] {
  return visibleDashboardRows({ sections, sectionLoading }).map(
    (row) => row.tour
  );
}

describe("visibleDashboardRows", () => {
  it("keeps every row, in catalog order, when every row has its data", () => {
    expect(tours(ALL_DATA)).toEqual(EVERY_ROW);
  });

  it("drops only the data-conditional rows once their sections settle with no data", () => {
    expect(tours(NO_DATA)).toEqual([
      DashboardRowTour.Stats,
      DashboardRowTour.Models,
      DashboardRowTour.Prs,
      DashboardRowTour.Distribution,
    ]);
  });

  it.each(DATA_CONDITIONAL_ROWS)(
    "drops %s, and no other row, when only its own data is missing",
    (tour, section, chart) => {
      const charts = allCharts();
      Reflect.deleteProperty(charts[section], chart);

      expect(tours(sectionsWith(charts))).toEqual(
        EVERY_ROW.filter((row) => row !== tour)
      );
    }
  );

  it.each(DATA_CONDITIONAL_ROWS)(
    "keeps %s while its section is still loading, so the layout does not reflow",
    (tour, section) => {
      expect(tours(NO_DATA, { ...ALL_SETTLED, [section]: true })).toContain(
        tour
      );
    }
  );
});

describe("recentSessionsAnchorRow", () => {
  it("anchors under the activity row when it is shown, and under stats when it is not", () => {
    expect(recentSessionsAnchorRow(visibleDashboardRows(ALL_VISIBLE))).toBe(
      DashboardRowTour.Activity
    );
    expect(recentSessionsAnchorRow(visibleDashboardRows(NONE_VISIBLE))).toBe(
      DashboardRowTour.Stats
    );
  });
});

const ALL_VISIBLE = {
  sections: ALL_DATA,
  sectionLoading: ALL_SETTLED,
};
const NONE_VISIBLE = { ...ALL_VISIBLE, sections: NO_DATA };
