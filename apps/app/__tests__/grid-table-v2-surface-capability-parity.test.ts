import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PRODUCT_GRID_FAVORITE_SUPPLIED_PROPS } from "@repo/app/shared/lib/product-grid-favorites";
import { PRODUCT_GRID_ROW_DRAG_SUPPLIED_PROPS } from "@repo/app/shared/lib/product-grid-row-drag-props";
import { describe, expect, it } from "vitest";
import {
  GRID_TABLE_V2_COMPONENT_MODULE,
  GRID_TABLE_V2_COMPONENT_NAME,
  GRID_TABLE_V2_COMPONENT_PATH,
  PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
} from "./support/grid-table-v2-component-targets";
import {
  BRANCHES_GRID_LEDGER,
  GRID_TABLE_V2_SURFACE_LEDGERS,
  SESSIONS_GRID_LEDGER,
} from "./support/grid-table-v2-surface-ledgers";
import { propsPassedToImported } from "./support/jsx-mount-props";
import {
  RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER,
  RESPONSIVE_NARROW_GRIDVIEW_INFORMATION_RULES,
} from "./support/responsive-narrow-gridview-ledgers";
import {
  gatedClaimProblem,
  moduleReferencesIdentifier,
} from "./support/surface-capability-gate";
import {
  capabilityDrift,
  declaredOptionalProps,
  type HostCapabilityLedger,
  productionMountsOf,
  SUPPLIED,
  unledgeredMounts,
} from "./support/surface-capability-parity";

const REPO_ROOT = path.join(process.cwd(), "..", "..");
const SEARCH_ROOTS = ["apps", "packages"];
const REPO_WALK_TIMEOUT_MS = 60_000;
const COMPONENT_FILE = path.join(REPO_ROOT, GRID_TABLE_V2_COMPONENT_PATH);

const DECLARED_OPTIONAL = declaredOptionalProps(
  readFileSync(COMPONENT_FILE, "utf8"),
  GRID_TABLE_V2_COMPONENT_NAME,
  COMPONENT_FILE
);

describe("PRD-727 tracked child evidence", () => {
  it("maps the ISS-9377 audit to stable, non-duplicated owners and evidence", () => {
    const ids = RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER).toHaveLength(8);
    expect(
      new Set(RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER.map((row) => row.kind))
    ).toEqual(
      new Set(["adapter", "champion", "data-dependency", "defect", "non-goal"])
    );
    expect(RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER).toStrictEqual([
      {
        behavior: "Viewport-based one-column Name projection",
        disposition: "adopted",
        evidence:
          "Shared header, row, group, tree, focus, and ARIA render path",
        id: "RNG-AUDIT-001",
        kind: "champion",
        owner: "GridTableV2",
        paths: ["packages/design-system/components/ui/grid-table-v2.tsx"],
      },
      {
        behavior: "Sessions row mapping, status, tags, Favorite, and actions",
        disposition: "adopted",
        evidence:
          "Domain renderLead/renderCell and product compatibility adapter",
        id: "RNG-AUDIT-002",
        kind: "adapter",
        owner: "SessionsListSurfaceV2",
        paths: [
          "packages/app/agents/components/sessions/sessions-list-surface-v2.tsx",
        ],
      },
      {
        behavior: "Branches row mapping, syncing precedence, tags, and actions",
        disposition: "adopted",
        evidence: "Approved Branches grid adapter",
        id: "RNG-AUDIT-003",
        kind: "adapter",
        owner: "BranchesGridV2",
        paths: ["packages/app/branches/components/branches-grid-v2.tsx"],
      },
      {
        behavior:
          "Documents, project, and Generic Artifact production adoption",
        disposition: "adopted",
        evidence:
          "ProductGridTableV2 callers and default-off compatibility adapters",
        id: "RNG-AUDIT-004",
        kind: "adapter",
        owner: "Product grid callers",
        paths: [
          "packages/app/documents/components/table/document-row.tsx",
          "packages/app/shared/components/product-grid-table-v2.tsx",
        ],
      },
      {
        behavior: "Closed-by-default web and Desktop rollout",
        disposition: "preserved",
        evidence: "One PostHog key plus viewport media query",
        id: "RNG-AUDIT-005",
        kind: "data-dependency",
        owner: "Responsive narrow Gridview feature-flag adapter",
        paths: [
          "packages/app/shared/feature-flags/use-responsive-narrow-gridview.ts",
        ],
      },
      {
        behavior:
          "Documents must not re-enter container-width cards while flag on",
        disposition: "defect-fixed",
        evidence: "DocumentRow flag-on veto plus production routing coverage",
        id: "RNG-AUDIT-006",
        kind: "defect",
        owner: "DocumentRow",
        paths: ["packages/app/documents/components/table/document-row.tsx"],
      },
      {
        behavior: "Explicit Board/Card view",
        disposition: "unchanged-non-goal",
        evidence: "Separate PRD-724 surface, never the responsive fallback",
        id: "RNG-AUDIT-007",
        kind: "non-goal",
        owner: "Board/Card surfaces",
        paths: ["packages/app/documents/components/table/table-view-menu.tsx"],
      },
      {
        behavior: "Selection reconciliation and toolbar model",
        disposition: "unchanged-non-goal",
        evidence: "Owned by #8900 and #8922 respectively",
        id: "RNG-AUDIT-008",
        kind: "non-goal",
        owner: "Adjacent active work",
        paths: [
          "packages/design-system/components/ui/table-bulk-action-bar.tsx",
          "packages/design-system/components/ui/grid-table-toolbar.tsx",
        ],
      },
    ]);
    expect(
      RESPONSIVE_NARROW_GRIDVIEW_AUDIT_LEDGER.every(
        (row) =>
          row.owner.length > 0 &&
          row.evidence.length > 0 &&
          row.paths.length > 0 &&
          row.paths.every((repoPath) =>
            existsSync(path.join(REPO_ROOT, repoPath))
          )
      )
    ).toBe(true);
  });

  it("keeps the ISS-9520 narrow information rules paired with wide behavior", () => {
    const ids = RESPONSIVE_NARROW_GRIDVIEW_INFORMATION_RULES.map(
      (row) => row.id
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(RESPONSIVE_NARROW_GRIDVIEW_INFORMATION_RULES).toHaveLength(8);
    expect(RESPONSIVE_NARROW_GRIDVIEW_INFORMATION_RULES).toStrictEqual([
      {
        disposition: "adopted",
        id: "RNG-INFO-001",
        narrow: "Only the Name column header remains",
        owner: "GridTableV2 header",
        paths: ["packages/design-system/components/ui/grid-table-v2.tsx"],
        wide: "Every configured visible column remains",
      },
      {
        disposition: "adopted",
        id: "RNG-INFO-002",
        narrow: "Status icon precedes the ellipsized title",
        owner: "Domain lead adapters",
        paths: [
          "packages/app/agents/components/sessions/session-name-lead-cell.tsx",
          "packages/app/branches/components/approved-branches-grid-adapter.tsx",
        ],
        wide: "Existing status and title cells remain",
      },
      {
        disposition: "preserved",
        id: "RNG-INFO-003",
        narrow: "Group header spans the one-column row",
        owner: "Shared group renderer",
        paths: [
          "packages/design-system/components/ui/group-section-header.tsx",
        ],
        wide: "Group header spans the complete grid",
      },
      {
        disposition: "preserved",
        id: "RNG-INFO-004",
        narrow: "Tree disclosure and level remain on the Name row",
        owner: "Shared row renderer",
        paths: ["packages/design-system/components/ui/grid-table-v2-row.tsx"],
        wide: "Tree disclosure and level remain on the identity column",
      },
      {
        disposition: "preserved",
        id: "RNG-INFO-005",
        narrow: "Favorite and More remain reachable at the trailing edge",
        owner: "Domain utility/action adapters",
        paths: ["packages/design-system/components/ui/grid-table-v2-row.tsx"],
        wide: "Existing utility and action columns remain",
      },
      {
        disposition: "unchanged-non-goal",
        id: "RNG-INFO-006",
        narrow: "Tags are not shown in the narrow row (ISS-12959)",
        owner: "Wide Tags column",
        paths: [
          "packages/app/agents/components/sessions/sessions-list-grid-v2.tsx",
          "packages/app/branches/components/branches-grid-v2.tsx",
        ],
        wide: "Tags remain in their configured data column",
      },
      {
        disposition: "preserved",
        id: "RNG-INFO-007",
        narrow: "Select-all remains in the single header",
        owner: "Shared header selection control",
        paths: ["packages/design-system/components/ui/grid-table-v2.tsx"],
        wide: "Select-all remains in the identity header",
      },
      {
        disposition: "preserved",
        id: "RNG-INFO-008",
        narrow: "After-row and inline-create content uses the single track",
        owner: "Shared after-row renderer",
        paths: ["packages/design-system/lib/grid-table-v2-after-row.ts"],
        wide: "After-row content uses the complete track template",
      },
    ]);
    expect(
      RESPONSIVE_NARROW_GRIDVIEW_INFORMATION_RULES.every(
        (row) =>
          row.narrow.length > 0 &&
          row.wide.length > 0 &&
          row.paths.length > 0 &&
          row.paths.every((repoPath) =>
            existsSync(path.join(REPO_ROOT, repoPath))
          )
      )
    ).toBe(true);
  });
});

describe.each(GRID_TABLE_V2_SURFACE_LEDGERS)(
  "$hostPath → GridTableV2 parity",
  (ledger: HostCapabilityLedger) => {
    const hostCode = readFileSync(
      path.join(REPO_ROOT, ledger.hostPath),
      "utf8"
    );
    const supplied = suppliedProps(hostCode, ledger);

    it("classifies every optional capability, and every claim matches the JSX", () => {
      expect(
        capabilityDrift({
          declaredOptional: DECLARED_OPTIONAL,
          hostCode,
          ledger,
          supplied,
        })
      ).toStrictEqual([]);
    });

    it("reads a non-empty capability set from every source", () => {
      expect(DECLARED_OPTIONAL.size).toBeGreaterThan(0);
      expect(supplied.size).toBeGreaterThan(0);
      expect(Object.keys(ledger.capabilities)).toHaveLength(
        DECLARED_OPTIONAL.size
      );
      expect(Object.keys(ledger.kinds)).toHaveLength(DECLARED_OPTIONAL.size);
    });
  }
);

describe("GridTableV2 production mounts", () => {
  it(
    "has a ledger for every direct or rollout-bound production mount",
    () => {
      const directMounts = productionMountsOf({
        exportName: GRID_TABLE_V2_COMPONENT_NAME,
        moduleSuffix: path.basename(GRID_TABLE_V2_COMPONENT_PATH, ".tsx"),
        repoRoot: REPO_ROOT,
        searchRoots: SEARCH_ROOTS,
      });
      const rolloutMounts = productionMountsOf({
        exportName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
        moduleSuffix: path.basename(
          PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
          ".tsx"
        ),
        repoRoot: REPO_ROOT,
        searchRoots: SEARCH_ROOTS,
      });
      const directLeafMounts = directMounts.filter(
        (mount) => mount !== PRODUCT_GRID_TABLE_V2_COMPONENT_PATH
      );
      expect(
        unledgeredMounts({
          componentName: GRID_TABLE_V2_COMPONENT_NAME,
          ledgers: GRID_TABLE_V2_SURFACE_LEDGERS,
          mounts: directLeafMounts,
        })
      ).toStrictEqual([]);
      expect(
        unledgeredMounts({
          componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
          ledgers: GRID_TABLE_V2_SURFACE_LEDGERS,
          mounts: rolloutMounts,
        })
      ).toStrictEqual([]);
      expect(directMounts).toContain(PRODUCT_GRID_TABLE_V2_COMPONENT_PATH);
      expect(directLeafMounts.length).toBeGreaterThan(0);
      expect(rolloutMounts.length).toBeGreaterThan(0);
    },
    REPO_WALK_TIMEOUT_MS
  );
});

describe("the divergence this seam was blind to", () => {
  const branchesCode = readFileSync(
    path.join(REPO_ROOT, BRANCHES_GRID_LEDGER.hostPath),
    "utf8"
  );
  const branchesSupplied = suppliedProps(branchesCode, BRANCHES_GRID_LEDGER);
  const onlyOnSessions = Object.keys(SESSIONS_GRID_LEDGER.capabilities)
    .filter((prop) => SESSIONS_GRID_LEDGER.capabilities[prop] === SUPPLIED)
    .filter((prop) => !branchesSupplied.has(prop))
    .sort();

  it("has capabilities one surface wires and the other does not", () => {
    expect(onlyOnSessions.length).toBeGreaterThan(0);
  });

  it.each(onlyOnSessions)(
    'reddens when Branches claims "%s" it does not pass',
    (prop) => {
      const claimed: HostCapabilityLedger = {
        ...BRANCHES_GRID_LEDGER,
        capabilities: {
          ...BRANCHES_GRID_LEDGER.capabilities,
          [prop]: SUPPLIED,
        },
      };
      const problems = capabilityDrift({
        declaredOptional: DECLARED_OPTIONAL,
        hostCode: branchesCode,
        ledger: claimed,
        supplied: branchesSupplied,
      });
      expect(
        problems.filter((problem) => !problem.includes(`"${prop}"`))
      ).toStrictEqual([]);
      expect(problems.join("\n")).toContain(
        `${claimed.hostPath}: capability "${prop}" is classified supplied but this host does not pass it to ${claimed.componentName}, so the affordance never renders.`
      );
    }
  );
});

describe("the gated claim", () => {
  const branchesCode = `
import { ${BRANCHES_GRID_LEDGER.componentName} } from "${BRANCHES_GRID_LEDGER.componentModule}";
export function GatedTable({ items }) {
  const pin = useFeatureFlagEnabledOptional(${GATE});
  const columns = useFeatureFlagEnabledOptional(${UNRELATED_BUT_PRESENT_IDENTIFIER});
  const gridProps = { items, columns };
  return pin ? (
    <${BRANCHES_GRID_LEDGER.componentName} {...gridProps} pinLeadColumn />
  ) : (
    <${BRANCHES_GRID_LEDGER.componentName} {...gridProps} />
  );
}
`;
  const branchesSupplied = suppliedProps(branchesCode, BRANCHES_GRID_LEDGER);
  const GATED_PROP = "pinLeadColumn";

  const driftWith = (
    capabilities: HostCapabilityLedger["capabilities"],
    hostCode: string | undefined
  ) =>
    capabilityDrift({
      declaredOptional: new Set([GATED_PROP, "renderAfterItem"]),
      hostCode,
      ledger: {
        ...BRANCHES_GRID_LEDGER,
        capabilities: Object.fromEntries(
          Object.entries(capabilities).filter(
            ([key]) => key === GATED_PROP || key === "renderAfterItem"
          )
        ),
      },
      supplied: branchesSupplied,
    });

  it("accepts a gate that decides whether the capability is passed", () => {
    expect(
      driftWith(
        {
          ...BRANCHES_GRID_LEDGER.capabilities,
          [GATED_PROP]: { gatedOn: GATE },
        },
        branchesCode
      )
    ).toStrictEqual([]);
  });

  it("refuses a gated claim with no host source to check it against", () => {
    expect(
      driftWith(
        {
          ...BRANCHES_GRID_LEDGER.capabilities,
          [GATED_PROP]: { gatedOn: GATE },
        },
        undefined
      )
    ).toContain(
      `${BRANCHES_GRID_LEDGER.hostPath}: capability "${GATED_PROP}" is declared gated on "${GATE}", but this check was given no host source to verify that against. A gated claim is only a claim; pass the host's code so the split can be read.`
    );
  });

  it("refuses a gated claim over a capability NO mount passes", () => {
    expect(
      driftWith(
        {
          ...BRANCHES_GRID_LEDGER.capabilities,
          renderAfterItem: { gatedOn: GATE },
        },
        branchesCode
      )
    ).toContain(
      `${BRANCHES_GRID_LEDGER.hostPath}: capability "renderAfterItem" is declared gated on "${GATE}", but NO mount in this module passes it, so nothing here is gated — the capability is simply absent. Pass it on the open branch, or classify it as the omission it is.`
    );
  });

  it("refuses a gate the module no longer references", () => {
    expect(
      driftWith(
        {
          ...BRANCHES_GRID_LEDGER.capabilities,
          [GATED_PROP]: { gatedOn: RETIRED_GATE },
        },
        branchesCode
      )
    ).toContain(gateNotReadProblem(RETIRED_GATE));
  });

  it("refuses a real identifier that does not decide the split", () => {
    expect(
      driftWith(
        {
          ...BRANCHES_GRID_LEDGER.capabilities,
          [GATED_PROP]: { gatedOn: UNRELATED_BUT_PRESENT_IDENTIFIER },
        },
        branchesCode
      )
    ).toContain(gateNotReadProblem(UNRELATED_BUT_PRESENT_IDENTIFIER));
  });

  it("confirms the unrelated identifier really is referenced by the fixture", () => {
    expect(
      moduleReferencesIdentifier(branchesCode, UNRELATED_BUT_PRESENT_IDENTIFIER)
    ).toBe(true);
  });

  it("answers false for an identifier the module never binds", () => {
    expect(moduleReferencesIdentifier(branchesCode, ABSENT_IDENTIFIER)).toBe(
      false
    );
  });

  function gateNotReadProblem(gate: string): string {
    return `${BRANCHES_GRID_LEDGER.hostPath}: capability "${GATED_PROP}" is declared gated on "${gate}", which is not read by the condition that actually decides whether this capability is passed. Name the gate that condition reads, or classify the capability as supplied now that nothing withholds it.`;
  }
});

function twoSplitHost(secondGate: string): string {
  return `
import { ${GRID_TABLE_V2_COMPONENT_NAME} } from "${GRID_TABLE_V2_COMPONENT_MODULE}";

export function FirstTable({ items }) {
  const pinFirst = useFeatureFlagEnabledOptional(${GATE});
  return pinFirst ? (
    <${GRID_TABLE_V2_COMPONENT_NAME} items={items} pinLeadColumn />
  ) : (
    <${GRID_TABLE_V2_COMPONENT_NAME} items={items} />
  );
}

export function SecondTable({ items }) {
  const pinSecond = useFeatureFlagEnabledOptional(${secondGate});
  return pinSecond ? (
    <${GRID_TABLE_V2_COMPONENT_NAME} items={items} pinLeadColumn />
  ) : (
    <${GRID_TABLE_V2_COMPONENT_NAME} items={items} />
  );
}
`;
}

describe("a host with two independent splits", () => {
  const problemFor = (hostCode: string) =>
    gatedClaimProblem({
      exportName: GRID_TABLE_V2_COMPONENT_NAME,
      gate: GATE,
      hostCode,
      moduleSpecifier: GRID_TABLE_V2_COMPONENT_MODULE,
      prop: "pinLeadColumn",
      suppliedOnAnyMount: new Set(["pinLeadColumn"]),
    });

  it("refuses a gate that decides only the first of them", () => {
    expect(problemFor(twoSplitHost(UNRELATED_BUT_PRESENT_IDENTIFIER))).toBe(
      `is declared gated on "${GATE}", which is not read by the condition that actually decides whether this capability is passed. Name the gate that condition reads, or classify the capability as supplied now that nothing withholds it.`
    );
  });

  it("accepts a gate that decides both of them", () => {
    expect(problemFor(twoSplitHost(GATE))).toBeUndefined();
  });
});

const GATE = "BRANCHES_PINNED_NAME_COLUMN_FEATURE_FLAG_KEY";
const RETIRED_GATE = "SESSIONS_PINNED_LEAD_COLUMN_FEATURE_FLAG_KEY";
const UNRELATED_BUT_PRESENT_IDENTIFIER =
  "BRANCHES_COLUMN_REGISTRY_FEATURE_FLAG_KEY";
const ABSENT_IDENTIFIER = "NOT_AN_IDENTIFIER_THIS_MODULE_BINDS";

function suppliedProps(
  hostCode: string,
  ledger: HostCapabilityLedger
): ReadonlySet<string> {
  const supplied = propsPassedToImported(
    hostCode,
    ledger.componentModule,
    ledger.componentName
  );
  if (ledger.componentName !== PRODUCT_GRID_COMPONENT_NAME) {
    return supplied;
  }
  return new Set([
    ...supplied,
    ...(supplied.has("favorite") ? PRODUCT_GRID_FAVORITE_SUPPLIED_PROPS : []),
    ...(supplied.has("rowDrag") ? PRODUCT_GRID_ROW_DRAG_SUPPLIED_PROPS : []),
  ]);
}

const PRODUCT_GRID_COMPONENT_NAME = "ProductGridTableV2";
