import { readFileSync } from "node:fs";
import path from "node:path";
import { BRANCHES_LIST_SURFACE_V2_CAPABILITY_KINDS } from "@repo/app/branches/components/branches-list-surface-v2-capability-kinds";
import { describe, expect, it } from "vitest";
import { propsPassedToImported } from "./support/jsx-mount-props";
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

const ROUTE_LINKS =
  "This host uses getBranchHref, so a custom renderBranchLink seam would duplicate the link path.";

const NO_SCROLL_RESTORE =
  "Neither Branches shell restores a list scroll position — there is no history-scroll observer behind this table on either — so the ref would be handed to nothing. PLN-1883/Daveth approved shipping ISS-7053 without one.";

const WEB_NO_GITHUB_CONNECT =
  "The summary strip's Connect-to-GitHub ask is Desktop-only by operator ruling on ISS-12638; the web page passes no githubConnect target.";

const WEB_LEDGER: HostCapabilityLedger = {
  componentModule: "@repo/app/branches/components/branches-list-surface-v2",
  componentName: "BranchesListSurfaceV2",
  componentPath:
    "packages/app/branches/components/branches-list-surface-v2.tsx",
  hostPath: "apps/app/app/(authenticated)/[orgSlug]/branches/page.tsx",
  kinds: BRANCHES_LIST_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    bulkActions: SUPPLIED,
    className: SUPPLIED,
    collapsedGroups: SUPPLIED,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    continuation: SUPPLIED,

    customFields: SUPPLIED,
    getBranchHref: SUPPLIED,
    getSessionHref: SUPPLIED,
    getSessionsHref: SUPPLIED,
    grouping: SUPPLIED,
    hasCompletePopulation: SUPPLIED,
    historyListTestId: SUPPLIED,
    includePriorityColumn: SUPPLIED,

    includeProjectColumn: SUPPLIED,

    includeTagsColumn: SUPPLIED,

    githubConnect: { notSupported: WEB_NO_GITHUB_CONNECT },
    githubConnectOutcome: { notSupported: WEB_NO_GITHUB_CONNECT },
    githubReturnStatus: SUPPLIED,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onCollapsedGroupsChange: SUPPLIED,
    onGroupingChange: SUPPLIED,
    renderBranchLink: { notSupported: ROUTE_LINKS },
    renderBranchStatus: { inertUnder: "getBranchHref" },

    serverGroups: SUPPLIED,
    stallCta: SUPPLIED,
    stallPhase: SUPPLIED,
    tableScrollRef: { notSupported: NO_SCROLL_RESTORE },
    tableScrollTestId: SUPPLIED,
    tagsReadOnly: {
      notSupported:
        "Web tag editability is resolved from row permissions, not from the desktop offline state.",
    },
  },
};

const DESKTOP_LEDGER: HostCapabilityLedger = {
  componentModule: "@repo/app/branches/components/branches-list-surface-v2",
  componentName: "BranchesListSurfaceV2",
  componentPath:
    "packages/app/branches/components/branches-list-surface-v2.tsx",
  hostPath: "apps/desktop/src/renderer/components/branches/branches-view.tsx",
  kinds: BRANCHES_LIST_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    bulkActions: SUPPLIED,
    className: SUPPLIED,
    collapsedGroups: SUPPLIED,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    continuation: SUPPLIED,

    customFields: SUPPLIED,
    getBranchHref: SUPPLIED,
    getSessionHref: SUPPLIED,
    getSessionsHref: SUPPLIED,
    grouping: SUPPLIED,
    hasCompletePopulation: SUPPLIED,
    historyListTestId: SUPPLIED,

    includePriorityColumn: SUPPLIED,

    includeProjectColumn: SUPPLIED,

    includeTagsColumn: SUPPLIED,
    githubConnect: SUPPLIED,
    githubConnectOutcome: SUPPLIED,
    githubReturnStatus: {
      notSupported:
        "Desktop's connect handoff is an IPC leg with no browser OAuth return, so there is no query status to report. Desktop's asks — the stalled-load slot's (ISS-10645) and the summary strip's (ISS-12638) — report their outcome through `DesktopConnectStatus` in this renderer rather than a return query.",
    },
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onCollapsedGroupsChange: SUPPLIED,
    onGroupingChange: SUPPLIED,
    renderBranchLink: { notSupported: ROUTE_LINKS },
    renderBranchStatus: { inertUnder: "getBranchHref" },

    serverGroups: SUPPLIED,
    stallCta: SUPPLIED,
    stallPhase: SUPPLIED,
    tableScrollRef: { notSupported: NO_SCROLL_RESTORE },
    tableScrollTestId: SUPPLIED,
    tagsReadOnly: SUPPLIED,
  },
};

const LEDGERS = [WEB_LEDGER, DESKTOP_LEDGER];

describe.each(LEDGERS)(
  "$hostPath BranchesListSurfaceV2 capabilities",
  (ledger) => {
    const declaredOptional = declaredOptionalProps(
      readFileSync(path.join(REPO_ROOT, ledger.componentPath), "utf8"),
      ledger.componentName,
      path.join(REPO_ROOT, ledger.componentPath)
    );
    const supplied = propsPassedToImported(
      readFileSync(path.join(REPO_ROOT, ledger.hostPath), "utf8"),
      ledger.componentModule,
      ledger.componentName
    );

    it("classifies every optional capability, and every claim matches the JSX", () => {
      expect(
        capabilityDrift({ declaredOptional, ledger, supplied })
      ).toStrictEqual([]);
    });

    it("reads a non-empty capability set from both sources", () => {
      expect(declaredOptional.size).toBeGreaterThan(0);
      expect(supplied.size).toBeGreaterThan(0);
      expect(Object.keys(ledger.capabilities)).toHaveLength(
        declaredOptional.size
      );

      expect(Object.keys(ledger.kinds)).toHaveLength(declaredOptional.size);
    });
  }
);

describe("BranchesListSurfaceV2 production mounts", () => {
  it(
    "has a ledger for every production module that mounts it",
    () => {
      const mounts = productionMountsOf({
        exportName: "BranchesListSurfaceV2",
        moduleSuffix: "branches-list-surface-v2",
        repoRoot: REPO_ROOT,
        searchRoots: SEARCH_ROOTS,
      });

      expect(
        unledgeredMounts({
          componentName: "BranchesListSurfaceV2",
          ledgers: LEDGERS,
          mounts,
        })
      ).toStrictEqual([]);
      expect(mounts).toStrictEqual([
        "apps/app/app/(authenticated)/[orgSlug]/branches/page.tsx",
        "apps/desktop/src/renderer/components/branches/branches-view.tsx",
      ]);
    },
    REPO_WALK_TIMEOUT_MS
  );
});
