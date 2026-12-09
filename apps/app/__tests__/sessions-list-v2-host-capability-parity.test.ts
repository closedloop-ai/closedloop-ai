import { readFileSync } from "node:fs";
import path from "node:path";
import { SESSIONS_LIST_SURFACE_V2_CAPABILITY_KINDS } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-capability-kinds";
import { PRESENTATION } from "@repo/app/shared/lib/surface-capability-kind";
import { describe, expect, it } from "vitest";
import { SESSIONS_LIST_V2_HOST_CAPABILITY_KINDS } from "../components/agent-sessions/sessions-list-v2-host-capability-kinds";
import { AGENT_INVOCATIONS_SURFACE_LEDGER } from "./support/agent-invocations-surface-ledger";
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

const GET_ONLY =
  "Both Sessions routes are GET-only; ISS-8648/ISS-8649 add the write endpoints.";
const INERT_UNDER_CONTROLLED_VIEW = { inertUnder: "controlledView" } as const;
const NO_TOOLBAR_SLOT_CONTROL =
  "This host places no control in either toolbar slot — it has no action that belongs beside the table's own controls — and both omitted renders the shipped toolbar exactly.";
const DESKTOP_CLOUD_RECORD =
  "Cloud-owned: custom fields, projects and tags live on the cloud artifact record, which a local-mode session row has none of. The v1 desktop table renders none of them either.";
const DESKTOP_NO_WRITE =
  "The desktop Sessions IPC exposes no drag-regroup or inline-create write.";

const WEB_SURFACE_LEDGER: HostCapabilityLedger = {
  componentModule:
    "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  componentName: "SessionsListSurfaceV2",
  componentPath:
    "packages/app/agents/components/sessions/sessions-list-surface-v2.tsx",
  hostPath: "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
  kinds: SESSIONS_LIST_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    bulkActions: SUPPLIED,
    className: {
      notSupported:
        "The page owns the surface's outer box; the surface needs no class from here.",
    },
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    controlledView: SUPPLIED,
    customFields: SUPPLIED,
    errorRecoveryAction: SUPPLIED,
    exportItem: SUPPLIED,
    favorites: SUPPLIED,
    getSessionHref: SUPPLIED,
    groupDrop: { notSupported: GET_ONLY },
    groupOptions: SUPPLIED,
    hasConnectedAgent: SUPPLIED,
    hasSessionsOutsideWindow: SUPPLIED,
    hiddenSummaryCards: SUPPLIED,
    includeProjectFilter: SUPPLIED,
    initialDateRange: INERT_UNDER_CONTROLLED_VIEW,
    initialFacets: INERT_UNDER_CONTROLLED_VIEW,
    initialGrouping: INERT_UNDER_CONTROLLED_VIEW,
    initialScopeUserId: INERT_UNDER_CONTROLLED_VIEW,
    initialSearch: INERT_UNDER_CONTROLLED_VIEW,
    inlineCreate: { notSupported: GET_ONLY },
    isError: INERT_UNDER_CONTROLLED_VIEW,
    isLoading: SUPPLIED,
    isPending: SUPPLIED,
    isPlaceholderPage: SUPPLIED,
    isSyncing: {
      notSupported:
        "Desktop-only: it reports the local session source hydrating, which the cloud read has no analogue for. Neither web stack has ever wired it.",
    },
    loadingLabel: {
      notSupported:
        "ISS-9106: neither web Sessions stack has ever put words over a pending read — v1 and v2 both show the skeleton — so wiring copy here would ADD a state web does not have today rather than keep parity with one. The desktop stack, which does, supplies it.",
    },
    maxOffset: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.6): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    maxSortRules: {
      notSupported:
        "There is no rule this page's read drops. ISS-8335 carries every stacked rule onto the wire as `secondarySorts`, and `apps/api/app/agent-sessions/service/session-sort-rules.ts` resolves the whole ordered list server-side, so the cloud query applies exactly what the Sort menu shows. Capping here would retire a working control rather than stop the menu asserting an order the data never took.",
    },
    mode: {
      notSupported:
        "The 'auto' default is the responsive behaviour this page wants; naming a fixed mode would pin it.",
    },
    onAddField: {
      notSupported:
        "The surface already derives it from the supplied customFields controller (`onAddField ?? resolveAddFieldAction(customFields, …)`), which opens the dialog that controller owns. A second callback here would compete with it.",
    },
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupedViewChange: SUPPLIED,
    onPageSizeChange: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.6): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    onResetView: SUPPLIED,
    onRetry: SUPPLIED,
    onTimezoneModeChange: SUPPLIED,
    onToggleSummaryCard: SUPPLIED,
    onboardingAction: SUPPLIED,
    pageInfo: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.6): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    pagedSource: SUPPLIED,
    pageSize: SUPPLIED,
    groupLinkMemory: SUPPLIED,
    renderIssues: SUPPLIED,
    renderPriority: SUPPLIED,
    renderProjects: SUPPLIED,
    renderTags: SUPPLIED,
    resolveOwnerName: SUPPLIED,
    resolveProjectName: SUPPLIED,
    savedViews: { notSupported: GET_ONLY },
    selection: {
      notSupported:
        "The surface owns selection uncontrolled; bulk action descriptors receive its current selection through the rail.",
    },
    stallPhase: {
      notSupported:
        "FEA-3639's stall budget is desktop's: it bounds a local SQLite read on a pure-push client with no query-level timeout. This page reads the cloud HTTP source with the shared client's own retry, so it has no stall to report and `useLoadingStall` has no web caller.",
    },
    summaryCards: SUPPLIED,
    tableScrollRef: SUPPLIED,
    timezoneMode: SUPPLIED,
    toolbarPrimary: { notSupported: NO_TOOLBAR_SLOT_CONTROL },
    toolbarTrailing: { notSupported: NO_TOOLBAR_SLOT_CONTROL },
  },
};

const PAGE_HOST_LEDGER: HostCapabilityLedger = {
  componentModule: "@/components/agent-sessions/sessions-list-v2-host",
  componentName: "SessionsListV2Host",
  componentPath: "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
  hostPath:
    "apps/app/app/(authenticated)/[orgSlug]/sessions/sessions-v2-page.tsx",
  kinds: SESSIONS_LIST_V2_HOST_CAPABILITY_KINDS,
  capabilities: {
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    errorRecoveryAction: SUPPLIED,
    exportItem: SUPPLIED,
    getIssueHref: SUPPLIED,
    hasConnectedAgent: SUPPLIED,
    hasSessionsOutsideWindow: SUPPLIED,
    hiddenSummaryCards: SUPPLIED,
    isPlaceholderPage: SUPPLIED,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupedViewChange: SUPPLIED,
    onResetView: SUPPLIED,
    onRetry: { inertUnder: "errorRecoveryAction" },
    onTimezoneModeChange: SUPPLIED,
    onToggleSummaryCard: SUPPLIED,
    onboardingAction: SUPPLIED,
    pagedSource: SUPPLIED,
    projectFacetEnabled: SUPPLIED,
    summaryCards: SUPPLIED,
    tableScrollRef: SUPPLIED,
    timezoneMode: SUPPLIED,
    viewMemory: SUPPLIED,
  },
};

const DESKTOP_SURFACE_LEDGER: HostCapabilityLedger = {
  componentModule:
    "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  componentName: "SessionsListSurfaceV2",
  componentPath:
    "packages/app/agents/components/sessions/sessions-list-surface-v2.tsx",
  hostPath:
    "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx",
  kinds: SESSIONS_LIST_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    bulkActions: SUPPLIED,
    className: SUPPLIED,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    controlledView: SUPPLIED,
    customFields: SUPPLIED,
    errorRecoveryAction: SUPPLIED,
    exportItem: SUPPLIED,
    favorites: SUPPLIED,
    getSessionHref: SUPPLIED,
    groupDrop: { notSupported: DESKTOP_NO_WRITE },
    groupOptions: SUPPLIED,
    hasConnectedAgent: SUPPLIED,
    hasSessionsOutsideWindow: SUPPLIED,
    hiddenSummaryCards: SUPPLIED,
    includeProjectFilter: { notSupported: DESKTOP_CLOUD_RECORD },
    initialDateRange: INERT_UNDER_CONTROLLED_VIEW,
    initialFacets: INERT_UNDER_CONTROLLED_VIEW,
    initialGrouping: INERT_UNDER_CONTROLLED_VIEW,
    initialScopeUserId: INERT_UNDER_CONTROLLED_VIEW,
    initialSearch: INERT_UNDER_CONTROLLED_VIEW,
    inlineCreate: { notSupported: DESKTOP_NO_WRITE },
    isError: INERT_UNDER_CONTROLLED_VIEW,
    isLoading: SUPPLIED,
    isPending: SUPPLIED,
    isPlaceholderPage: SUPPLIED,
    isSyncing: SUPPLIED,
    loadingLabel: SUPPLIED,
    maxOffset: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.7): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    maxSortRules: SUPPLIED,
    mode: {
      notSupported:
        "The 'auto' default is the responsive behaviour this window wants; naming a fixed mode would pin it.",
    },
    onAddField: { notSupported: DESKTOP_CLOUD_RECORD },
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onPageSizeChange: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.7): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    onResetView: SUPPLIED,
    onRetry: SUPPLIED,
    onTimezoneModeChange: SUPPLIED,
    onToggleSummaryCard: SUPPLIED,
    onboardingAction: {
      notSupported:
        "The v1 branch passes none either: `hasConnectedAgent` alone drives the onboarding empty, and in local mode the monitor IS the agent so the ask never fires.",
    },
    pageInfo: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.7): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    pageSize: {
      notSupported:
        "ISS-13034 (PLN-2230 T-6.7): this host walks keyset pages through `pagedSource`, which renders no page footer, so the offset footer's inputs have nothing to drive.",
    },
    pagedSource: SUPPLIED,
    onGroupedViewChange: SUPPLIED,
    groupLinkMemory: SUPPLIED,
    renderIssues: SUPPLIED,
    renderPriority: SUPPLIED,
    renderProjects: SUPPLIED,
    renderTags: SUPPLIED,
    resolveOwnerName: {
      notSupported:
        "One signed-in reader's own sessions; there is no second owner to name and no `?userId=` scope to name one for.",
    },
    resolveProjectName: { notSupported: DESKTOP_CLOUD_RECORD },
    savedViews: {
      notSupported:
        "This shell persists ONE view through `useSessionsViewState('sessions:desktop')` and has no named-view store to list, save into, or delete from.",
    },
    stallPhase: SUPPLIED,
    timezoneMode: SUPPLIED,
    selection: {
      notSupported:
        "The surface owns selection uncontrolled; eligible cloud rows receive the supplied tag action while local rows retain their no-write default.",
    },
    summaryCards: SUPPLIED,
    tableScrollRef: SUPPLIED,
    toolbarPrimary: { notSupported: NO_TOOLBAR_SLOT_CONTROL },
    toolbarTrailing: { notSupported: NO_TOOLBAR_SLOT_CONTROL },
  },
};

const LEDGERS = [
  WEB_SURFACE_LEDGER,
  PAGE_HOST_LEDGER,
  DESKTOP_SURFACE_LEDGER,
  AGENT_INVOCATIONS_SURFACE_LEDGER,
];

describe.each(LEDGERS)(
  "$hostPath capability parity",
  (ledger: HostCapabilityLedger) => {
    const componentFile = path.join(REPO_ROOT, ledger.componentPath);
    const declaredOptional = declaredOptionalProps(
      readFileSync(componentFile, "utf8"),
      ledger.componentName,
      componentFile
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

describe("the notSupported entry this guard used to accept", () => {
  const presentationProps = Object.keys(
    DESKTOP_SURFACE_LEDGER.capabilities
  ).filter((prop) => DESKTOP_SURFACE_LEDGER.kinds[prop] === PRESENTATION);
  const componentFile = path.join(
    REPO_ROOT,
    DESKTOP_SURFACE_LEDGER.componentPath
  );

  it("has presentation capabilities to mutate", () => {
    expect(presentationProps.length).toBeGreaterThan(0);
  });

  it.each(presentationProps)(
    'reddens when "%s" is notSupported-ed away',
    (prop) => {
      const restored: HostCapabilityLedger = {
        ...DESKTOP_SURFACE_LEDGER,
        capabilities: {
          ...DESKTOP_SURFACE_LEDGER.capabilities,
          [prop]: { notSupported: "See onPageSizeChange." },
        },
      };
      expect(
        capabilityDrift({
          declaredOptional: declaredOptionalProps(
            readFileSync(componentFile, "utf8"),
            restored.componentName,
            componentFile
          ),
          ledger: restored,
          supplied: propsPassedToImported(
            readFileSync(path.join(REPO_ROOT, restored.hostPath), "utf8"),
            restored.componentModule,
            restored.componentName
          ),
        })
      ).toStrictEqual([
        `${restored.hostPath}: capability "${prop}" is presentation on SessionsListSurfaceV2, so "notSupported" cannot be true of it — nothing stops this host passing a value, and omitting it silently swaps in the surface's own default. Pass it, or declare it inertWithout the companion this host withholds.`,
        `${restored.hostPath}: capability "${prop}" gives "See onPageSizeChange." as its notSupported reason, which only points at another entry instead of stating why this host cannot support it. Say what this host lacks, or declare it inertWithout/inertUnder that entry so the guard checks the dependency rather than a reader grading a sentence.`,
      ]);
    }
  );
});

describe.each(LEDGERS)(
  "$componentName production mounts",
  (ledger: HostCapabilityLedger) => {
    it(
      "has a ledger for every production module that mounts it",
      () => {
        const mounts = productionMountsOf({
          exportName: ledger.componentName,
          moduleSuffix: path.basename(ledger.componentPath, ".tsx"),
          repoRoot: REPO_ROOT,
          searchRoots: SEARCH_ROOTS,
        });
        expect(
          unledgeredMounts({
            componentName: ledger.componentName,
            ledgers: LEDGERS,
            mounts,
          })
        ).toStrictEqual([]);
        expect(mounts.length).toBeGreaterThan(0);
      },
      REPO_WALK_TIMEOUT_MS
    );
  }
);
