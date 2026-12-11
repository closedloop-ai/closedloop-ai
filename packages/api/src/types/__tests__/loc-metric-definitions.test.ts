import { describe, expect, it } from "vitest";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
  locMetricDefinition,
} from "../loc-metric-definitions.ts";
import {
  MERGED_LOC_PER_DOLLAR_DENOMINATOR,
  MERGED_LOC_PER_DOLLAR_NUMERATOR,
  MergedLocPerDollarBasis,
  resolveMergedLocPerDollarHow,
} from "../merged-loc-per-dollar-basis.ts";

const SHIPPED_DEFINITION_IDS = [
  "branch_canonical_publication_loc",
  "branch_detail_publication_loc",
  "branch_list_publication_loc",
  "branch_pushed_loc",
  "component_lines_changed",
  "session_detail_merged_loc",
  "session_merged_loc",
];

describe("the LOC definition registry", () => {
  it("holds exactly the seven shipped definitions", () => {
    expect(Object.keys(LOC_METRIC_DEFINITION).sort()).toEqual(
      SHIPPED_DEFINITION_IDS
    );
  });

  it("keeps the component ratio distinct from the merged Sessions one", () => {
    const component = locMetricDefinition(
      LocMetricDefinitionId.ComponentLinesChanged
    );
    const session = locMetricDefinition(LocMetricDefinitionId.SessionMergedLoc);
    expect(component.numerator).toBe("lines changed");
    expect(component.population).toBe("the sessions that used this component");
    expect(session.numerator).toBe("merged gross lines");
    expect(session.population).toBe("across sessions in range");
    expect(component.numerator).not.toBe(session.numerator);
    expect(component.population).not.toBe(session.population);
    expect(component.canonicalLabel).toBe(component.label);
    expect(component.canonicalLabel).not.toBe(session.canonicalLabel);
  });

  it("keeps the per-session ratio distinct from the summary one", () => {
    const row = locMetricDefinition(
      LocMetricDefinitionId.SessionDetailMergedLoc
    );
    const summary = locMetricDefinition(LocMetricDefinitionId.SessionMergedLoc);
    expect(row.numerator).toBe(summary.numerator);
    expect(row.denominator).toBe("this session's own estimated cost");
    expect(row.population).toBe("this session");
    expect(summary.denominator).toBe(
      "the total estimated cost across matched sessions"
    );
    expect(summary.population).toBe("across sessions in range");
    expect(row.denominator).not.toBe(summary.denominator);
    expect(row.population).not.toBe(summary.population);
    expect(row.label).toBe(summary.label);
    expect(row.canonicalLabel).toBe(summary.canonicalLabel);
  });

  it("states a numerator, a denominator and a population for every one", () => {
    for (const id of SHIPPED_DEFINITION_IDS) {
      const definition = LOC_METRIC_DEFINITION[id as LocMetricDefinitionId];
      expect(definition.numerator.length).toBeGreaterThan(0);
      expect(definition.denominator.length).toBeGreaterThan(0);
      expect(definition.population.length).toBeGreaterThan(0);
      expect(definition.label.length).toBeGreaterThan(0);
      expect(definition.canonicalLabel.length).toBeGreaterThan(0);
      expect(definition.unitLabel.length).toBeGreaterThan(0);
    }
  });

  it("splits the Sessions basis without writing new words", () => {
    const session = locMetricDefinition(LocMetricDefinitionId.SessionMergedLoc);
    const numerator = session.numerator;
    const reassembled = `${numerator[0].toUpperCase()}${numerator.slice(1)} divided by ${session.denominator}.`;
    expect(reassembled).toBe(
      resolveMergedLocPerDollarHow(
        MergedLocPerDollarBasis.MergedLinesOverTotalCost
      )
    );
    expect(numerator).toBe(MERGED_LOC_PER_DOLLAR_NUMERATOR);
    expect(session.denominator).toBe(MERGED_LOC_PER_DOLLAR_DENOMINATOR);
  });

  it("serves the shipped spelling and the canonical spelling side by side", () => {
    const session = locMetricDefinition(LocMetricDefinitionId.SessionMergedLoc);
    expect(session.label).toBe("LOC / $");
    expect(session.canonicalLabel).toBe("Merged LOC per $");
    const branchList = locMetricDefinition(
      LocMetricDefinitionId.BranchListPublicationLoc
    );
    expect(branchList.label).toBe("LOC per $");
    expect(branchList.canonicalLabel).toBe("Pushed LOC per $");
  });

  it("carries the compact unit every entry's card prints", () => {
    for (const id of SHIPPED_DEFINITION_IDS) {
      expect(LOC_METRIC_DEFINITION[id as LocMetricDefinitionId].unitLabel).toBe(
        "LOC/$"
      );
    }
  });
});
