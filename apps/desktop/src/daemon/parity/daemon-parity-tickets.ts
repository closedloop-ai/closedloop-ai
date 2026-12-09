export const DAEMON_PARITY_MANIFEST_VERSION = 1;

export const DAEMON_PARITY_SOURCE = {
  prd: "PRD-869",
  prdVersion: 2,
  auditedMainSha: "10adfc61d26d64e45d130da73e8b35e09ed17e30",
} as const;

export const DaemonParityTicket = {
  Manifest: "ISS-15237",
  DeviceRequestContext: "ISS-15238",
  ClaudeHookLifecycle: "ISS-15239",
  CodexOtelReconcile: "ISS-15240",
  Bootstrap: "ISS-15241",
  AccountOrgContinuation: "ISS-15242",
  OnboardingCompletion: "ISS-15243",
  LocalControls: "ISS-15244",
  SetupReadiness: "ISS-15245",
  ReleaseCandidate: "ISS-15246",
  PrivacyQualification: "ISS-15247",
  LifecycleQualification: "ISS-15248",
  ParityQualification: "ISS-15249",
  OnboardingQualification: "ISS-15250",
  CommercialEntry: "ISS-15251",
  ReleaseRecord: "ISS-15252",
} as const;
export type DaemonParityTicket =
  (typeof DaemonParityTicket)[keyof typeof DaemonParityTicket];

export type DaemonParityTicketEntry = {
  alias: string;
  acceptance: readonly string[];
  needsFirst: readonly DaemonParityTicket[];
};

export const DAEMON_PARITY_TICKETS: Record<
  DaemonParityTicket,
  DaemonParityTicketEntry
> = {
  [DaemonParityTicket.Manifest]: {
    alias: "t01",
    acceptance: [
      "t01@v1#AC-001",
      "t01@v1#AC-002",
      "t01@v1#AC-003",
      "t01@v1#AC-004",
      "t01@v1#AC-005",
    ],
    needsFirst: [],
  },
  [DaemonParityTicket.DeviceRequestContext]: {
    alias: "t02",
    acceptance: [
      "t02@v1#AC-001",
      "t02@v1#AC-002",
      "t02@v1#AC-003",
      "t02@v1#AC-004",
      "t02@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.Manifest],
  },
  [DaemonParityTicket.AccountOrgContinuation]: {
    alias: "t03",
    acceptance: [
      "t03@v1#AC-001",
      "t03@v1#AC-002",
      "t03@v1#AC-003",
      "t03@v1#AC-004",
      "t03@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.DeviceRequestContext],
  },
  [DaemonParityTicket.OnboardingCompletion]: {
    alias: "t04",
    acceptance: [
      "t04@v1#AC-001",
      "t04@v1#AC-002",
      "t04@v1#AC-003",
      "t04@v1#AC-004",
      "t04@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.DeviceRequestContext],
  },
  [DaemonParityTicket.ClaudeHookLifecycle]: {
    alias: "t05",
    acceptance: [
      "t05@v1#AC-001",
      "t05@v1#AC-002",
      "t05@v1#AC-003",
      "t05@v1#AC-004",
      "t05@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.Manifest],
  },
  [DaemonParityTicket.CodexOtelReconcile]: {
    alias: "t06",
    acceptance: [
      "t06@v1#AC-001",
      "t06@v1#AC-002",
      "t06@v1#AC-003",
      "t06@v1#AC-004",
      "t06@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.Manifest],
  },
  [DaemonParityTicket.LocalControls]: {
    alias: "t07",
    acceptance: [
      "t07@v1#AC-001",
      "t07@v1#AC-002",
      "t07@v1#AC-003",
      "t07@v1#AC-004",
      "t07@v1#AC-005",
    ],
    needsFirst: [
      DaemonParityTicket.Manifest,
      DaemonParityTicket.ClaudeHookLifecycle,
    ],
  },
  [DaemonParityTicket.SetupReadiness]: {
    alias: "t08",
    acceptance: [
      "t08@v1#AC-001",
      "t08@v1#AC-002",
      "t08@v1#AC-003",
      "t08@v1#AC-004",
      "t08@v1#AC-005",
      "t08@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.OnboardingCompletion,
      DaemonParityTicket.ClaudeHookLifecycle,
      DaemonParityTicket.CodexOtelReconcile,
      DaemonParityTicket.LocalControls,
    ],
  },
  [DaemonParityTicket.Bootstrap]: {
    alias: "t09",
    acceptance: [
      "t09@v1#AC-001",
      "t09@v1#AC-002",
      "t09@v1#AC-003",
      "t09@v1#AC-004",
      "t09@v1#AC-005",
    ],
    needsFirst: [DaemonParityTicket.Manifest],
  },
  [DaemonParityTicket.ReleaseCandidate]: {
    alias: "t10",
    acceptance: [
      "t10@v1#AC-001",
      "t10@v1#AC-002",
      "t10@v1#AC-003",
      "t10@v1#AC-004",
      "t10@v1#AC-005",
    ],
    needsFirst: [
      DaemonParityTicket.ClaudeHookLifecycle,
      DaemonParityTicket.CodexOtelReconcile,
      DaemonParityTicket.LocalControls,
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.Bootstrap,
    ],
  },
  [DaemonParityTicket.CommercialEntry]: {
    alias: "t11",
    acceptance: [
      "t11@v1#AC-001",
      "t11@v1#AC-002",
      "t11@v1#AC-003",
      "t11@v1#AC-004",
      "t11@v1#AC-005",
      "t11@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.AccountOrgContinuation,
      DaemonParityTicket.OnboardingCompletion,
      DaemonParityTicket.LocalControls,
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.Bootstrap,
      DaemonParityTicket.LifecycleQualification,
    ],
  },
  [DaemonParityTicket.PrivacyQualification]: {
    alias: "t12",
    acceptance: [
      "t12@v1#AC-001",
      "t12@v1#AC-002",
      "t12@v1#AC-003",
      "t12@v1#AC-004",
      "t12@v1#AC-005",
      "t12@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.OnboardingCompletion,
      DaemonParityTicket.LocalControls,
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.ReleaseCandidate,
    ],
  },
  [DaemonParityTicket.LifecycleQualification]: {
    alias: "t13",
    acceptance: [
      "t13@v1#AC-001",
      "t13@v1#AC-002",
      "t13@v1#AC-003",
      "t13@v1#AC-004",
      "t13@v1#AC-005",
      "t13@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.ReleaseCandidate,
    ],
  },
  [DaemonParityTicket.ParityQualification]: {
    alias: "t14",
    acceptance: [
      "t14@v1#AC-001",
      "t14@v1#AC-002",
      "t14@v1#AC-003",
      "t14@v1#AC-004",
      "t14@v1#AC-005",
      "t14@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.ClaudeHookLifecycle,
      DaemonParityTicket.CodexOtelReconcile,
      DaemonParityTicket.LocalControls,
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.ReleaseCandidate,
    ],
  },
  [DaemonParityTicket.OnboardingQualification]: {
    alias: "t15",
    acceptance: [
      "t15@v1#AC-001",
      "t15@v1#AC-002",
      "t15@v1#AC-003",
      "t15@v1#AC-004",
      "t15@v1#AC-005",
      "t15@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.AccountOrgContinuation,
      DaemonParityTicket.OnboardingCompletion,
      DaemonParityTicket.SetupReadiness,
      DaemonParityTicket.ReleaseCandidate,
    ],
  },
  [DaemonParityTicket.ReleaseRecord]: {
    alias: "t16",
    acceptance: [
      "t16@v1#AC-001",
      "t16@v1#AC-002",
      "t16@v1#AC-003",
      "t16@v1#AC-004",
      "t16@v1#AC-005",
      "t16@v1#AC-006",
    ],
    needsFirst: [
      DaemonParityTicket.Manifest,
      DaemonParityTicket.ReleaseCandidate,
      DaemonParityTicket.CommercialEntry,
      DaemonParityTicket.PrivacyQualification,
      DaemonParityTicket.LifecycleQualification,
      DaemonParityTicket.ParityQualification,
      DaemonParityTicket.OnboardingQualification,
    ],
  },
};

export const PriorDeliveryRole = {
  Umbrella: "umbrella",
  Distribution: "distribution",
  Parity: "parity",
  McpRegistration: "mcp-registration",
  Mesh: "mesh",
  McpAndStubParity: "mcp-and-stub-parity",
} as const;
export type PriorDeliveryRole =
  (typeof PriorDeliveryRole)[keyof typeof PriorDeliveryRole];

export type PriorDelivery = {
  ref: string;
  role: PriorDeliveryRole;
  prdLabel: string | null;
  evidence: readonly string[];
};

export const DAEMON_PRIOR_DELIVERY: readonly PriorDelivery[] = [
  {
    ref: "ISS-13451",
    role: PriorDeliveryRole.Umbrella,
    prdLabel: "standalone daemon umbrella",
    evidence: ["apps/desktop/src/daemon/daemon-root.ts"],
  },
  {
    ref: "ISS-13458",
    role: PriorDeliveryRole.Distribution,
    prdLabel: null,
    evidence: [
      "apps/desktop/packaging/homebrew/closedloop.rb.template",
      "apps/desktop/scripts/package-closedloop-cli.mjs",
    ],
  },
  {
    ref: "ISS-13459",
    role: PriorDeliveryRole.Parity,
    prdLabel: "release/packaging",
    evidence: ["apps/desktop/test/daemon-desktop-sync-parity.test.ts"],
  },
  {
    ref: "ISS-13460",
    role: PriorDeliveryRole.McpRegistration,
    prdLabel: null,
    evidence: ["apps/desktop/src/daemon/mcp/closedloop-mcp-registration.ts"],
  },
  {
    ref: "ISS-14073",
    role: PriorDeliveryRole.Mesh,
    prdLabel: "daemon Session Mesh",
    evidence: [
      "apps/desktop/src/daemon/cli/cli-session-mesh-step.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-hook-reconcile.ts",
    ],
  },
  {
    ref: "PR #10294",
    role: PriorDeliveryRole.McpAndStubParity,
    prdLabel: "MCP registration and parity checks",
    evidence: [
      "apps/desktop/src/daemon/cli/cli-setup-steps.ts",
      "apps/desktop/test/daemon-desktop-sync-parity.test.ts",
    ],
  },
];

export const OpenQuestionKind = {
  Product: "product",
} as const;
export type OpenQuestionKind =
  (typeof OpenQuestionKind)[keyof typeof OpenQuestionKind];

export type DaemonParityOpenQuestion = {
  id: string;
  kind: OpenQuestionKind;
  question: string;
  routedTo: DaemonParityOpenQuestionRouting | null;
  evidence: readonly string[];
};

const ROUTED_TO_MARISOL: DaemonParityOpenQuestionRouting = {
  decider: "Marisol Ashgrove",
  ruledBy: "Perrin Upcott",
  ruledOn: "2026-12-09",
  ruling: "Ask Marisol (Recommended)",
};

export const DaemonParityOpenQuestionId = {
  LiveCaptureHooks: "OQ-LIVE-CAPTURE-HOOKS",
  PrdSilentControls: "OQ-PRD-SILENT-CONTROLS",
} as const;
export type DaemonParityOpenQuestionId =
  (typeof DaemonParityOpenQuestionId)[keyof typeof DaemonParityOpenQuestionId];

export const DAEMON_PARITY_OPEN_QUESTIONS: Record<
  DaemonParityOpenQuestionId,
  DaemonParityOpenQuestion
> = {
  [DaemonParityOpenQuestionId.LiveCaptureHooks]: {
    id: DaemonParityOpenQuestionId.LiveCaptureHooks,
    kind: OpenQuestionKind.Product,
    routedTo: ROUTED_TO_MARISOL,
    question:
      "PRD-869 (hooks and integration parity, F3) requires a customer-operable live-capture hook enable/disable and Claude Notification capture without Electron, but HEAD gates the Claude live-hook path off at build time (CLAUDE_LIVE_HOOK_ENABLED = false, FEA-3729 #3374): Desktop's toggle reports enabled:false, boot uninstalls owned entries, and Claude captures through the watcher. Desktop parity is therefore an inert toggle. Which outcome do ISS-15239, ISS-15244 and ISS-15249 build to: mirror the inert Desktop toggle, re-enable the live-hook path, or drop the toggle and Notification requirement?",
    evidence: [
      "apps/desktop/src/main/agent-monitor/claude-live-hook-flag.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks-core.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks.ts",
      "apps/desktop/src/main/collectors/engine/collection-mode.ts",
    ],
  },
  [DaemonParityOpenQuestionId.PrdSilentControls]: {
    id: DaemonParityOpenQuestionId.PrdSilentControls,
    kind: OpenQuestionKind.Product,
    routedTo: ROUTED_TO_MARISOL,
    question:
      "Three mounted Desktop App controls have no PRD-869 classification: the API key (Security), saved origin profiles (API/web origin switching), and CLI binary path overrides. The daemon reads its origins from its own settings store with no CLI to change them, never configures the binary path resolver, and PRD-869 forbids a long-lived static token as the normal commercial login. Are these applicable daemon controls, visual-only, or retired?",
    evidence: [
      "apps/desktop/src/renderer/components/settings/security-tab.tsx",
      "apps/desktop/src/renderer/components/settings/gateway-profiles-card.tsx",
      "apps/desktop/src/renderer/components/settings/binary-paths-tab.tsx",
      "apps/desktop/src/daemon/daemon-auth-context.ts",
      "apps/desktop/src/main/app.ts",
    ],
  },
};

export type DaemonParityOpenQuestionRouting = {
  decider: string;
  ruledBy: string;
  ruledOn: string;
  ruling: string;
};
