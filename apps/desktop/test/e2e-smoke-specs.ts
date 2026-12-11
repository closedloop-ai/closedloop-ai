export type DesktopSmokeSpec = {
  readonly file: string;
  readonly reason: string;
};

export const DESKTOP_SMOKE_MAX_SPECS = 20;

export const DESKTOP_SMOKE_SPECS: readonly DesktopSmokeSpec[] = [
  {
    file: "startup-window-reveal.spec.ts",
    reason: "the window is actually revealed — every other spec needs one",
  },
  {
    file: "guest-single-progress-surface.spec.ts",
    reason: "startup reaches a ready state rather than hanging pre-ready",
  },
  {
    file: "all-views-smoke.spec.ts",
    reason: "every view mounts without throwing; the broadest cheap signal",
  },
  {
    file: "all-views-smoke-seeded.spec.ts",
    reason: "the same sweep with data present, which exercises real renders",
  },
  {
    file: "workspace-experience-shell-entry.spec.ts",
    reason: "the workspace shell is the frame every surface renders inside",
  },

  {
    file: "sessions-list-surface.spec.ts",
    reason: "Sessions list is the app's primary surface",
  },
  {
    file: "session-detail-surface.spec.ts",
    reason: "Session detail is the primary drill-down",
  },
  {
    file: "branches-page.spec.ts",
    reason: "Branches is the second primary surface",
  },
  {
    file: "branch-details.spec.ts",
    reason: "Branch detail drill-down, the Branches-side counterpart",
  },
  {
    file: "dashboard-kpi-values.spec.ts",
    reason: "the dashboard renders real measured values, not placeholders",
  },
  {
    file: "agents-list-surface-v2.spec.ts",
    reason: "Agents is the third primary surface and its own list stack",
  },

  {
    file: "legacy-nav-aliases.spec.ts",
    reason: "navigation resolves, including the aliases older links still use",
  },
  {
    file: "sessions-detail-route-switch.spec.ts",
    reason: "route transitions between list and detail hold their state",
  },
  {
    file: "responsive-pages.spec.ts",
    reason: "layout survives the viewport range the desktop window allows",
  },

  {
    file: "historical-import-utility-worker.spec.ts",
    reason:
      "the import pipeline ingests history; with it broken the app is empty",
  },
  {
    file: "sessions-flow.spec.ts",
    reason: "an end-to-end session flow, not a single surface in isolation",
  },
  {
    file: "insights-load-and-verify.spec.ts",
    reason: "derived insights load and reconcile against their source",
  },

  {
    file: "desktop-stale-token-recovery.spec.ts",
    reason: "a stale token recovers instead of wedging the signed-in app",
  },
  {
    file: "iss-10574-operating-mode.spec.ts",
    reason:
      "guest, offline, and sign-out account boundaries must hold across the launched app",
  },
  {
    file: "first-launch-dashboard-welcome.spec.ts",
    reason: "first launch opens on the Dashboard with the welcome modal",
  },
];
