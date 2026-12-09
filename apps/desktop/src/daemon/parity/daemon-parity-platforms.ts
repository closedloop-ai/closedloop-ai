import { DaemonParityTicket } from "./daemon-parity-tickets.js";

export const DaemonPlatform = {
  DarwinArm64: "darwin-arm64",
  DarwinX64: "darwin-x64",
  LinuxArm64Glibc: "linux-arm64-glibc",
  LinuxX64Glibc: "linux-x64-glibc",
} as const;
export type DaemonPlatform =
  (typeof DaemonPlatform)[keyof typeof DaemonPlatform];

export const DaemonServiceScope = {
  PerUser: "per-user",
} as const;
export type DaemonServiceScope =
  (typeof DaemonServiceScope)[keyof typeof DaemonServiceScope];

export type DaemonPlatformTarget = {
  arch: "arm64" | "x64";
  serviceScope: DaemonServiceScope;
  serviceManagers: readonly string[];
  keychain: string;
  prerequisites: readonly string[];
  sources: readonly string[];
} & ({ os: "darwin" } | { os: "linux"; libc: "glibc" });

const DARWIN_SERVICE = {
  serviceScope: DaemonServiceScope.PerUser,
  serviceManagers: [
    "Homebrew services (CLOSEDLOOP_HOMEBREW_PREFIX set, no data-dir override)",
    "launchd LaunchAgent in the user's gui domain",
  ],
  keychain: "macOS login keychain through /usr/bin/security",
  prerequisites: [
    "Homebrew with the closedloop-ai tap trusted",
    "Homebrew node (formula depends_on node)",
    "An unlocked login keychain for the signed-in user",
  ],
  sources: [
    "apps/desktop/src/daemon/service/resolve-service-manager.ts",
    "apps/desktop/src/daemon/service/launchd-service.ts",
    "apps/desktop/src/daemon/service/homebrew-service.ts",
    "apps/desktop/src/daemon/keychain/macos-keychain-backend.ts",
    "apps/desktop/packaging/homebrew/closedloop.rb.template",
  ],
} as const;

const LINUX_SERVICE = {
  serviceScope: DaemonServiceScope.PerUser,
  serviceManagers: [
    "Homebrew services (CLOSEDLOOP_HOMEBREW_PREFIX set, no data-dir override)",
    "systemd --user unit under XDG_CONFIG_HOME",
  ],
  keychain: "Secret Service through secret-tool",
  prerequisites: [
    "Homebrew on Linux with the closedloop-ai tap trusted",
    "Homebrew node (formula depends_on node)",
    "A user systemd instance and session bus reachable from the shell",
    "secret-tool installed with an unlocked Secret Service collection",
  ],
  sources: [
    "apps/desktop/src/daemon/service/resolve-service-manager.ts",
    "apps/desktop/src/daemon/service/systemd-service.ts",
    "apps/desktop/src/daemon/service/homebrew-service.ts",
    "apps/desktop/src/daemon/keychain/linux-secret-tool-backend.ts",
    "apps/desktop/packaging/homebrew/closedloop.rb.template",
  ],
} as const;

export const DAEMON_SUPPORTED_PLATFORMS: Record<
  DaemonPlatform,
  DaemonPlatformTarget
> = {
  [DaemonPlatform.DarwinArm64]: {
    os: "darwin",
    arch: "arm64",
    ...DARWIN_SERVICE,
  },
  [DaemonPlatform.DarwinX64]: { os: "darwin", arch: "x64", ...DARWIN_SERVICE },
  [DaemonPlatform.LinuxArm64Glibc]: {
    os: "linux",
    arch: "arm64",
    libc: "glibc",
    ...LINUX_SERVICE,
  },
  [DaemonPlatform.LinuxX64Glibc]: {
    os: "linux",
    arch: "x64",
    libc: "glibc",
    ...LINUX_SERVICE,
  },
};

export const DAEMON_UNSUPPORTED_PLATFORM_CLAIMS = [
  "windows",
  "musl",
  "pre-login-system-service",
] as const;

export const DaemonScenario = {
  ReleaseSmoke: "DQ-REL-SMOKE",
  PrivacyEgressInventory: "DQ-PRIV-EGRESS",
  PrivacyParseGate: "DQ-PRIV-PARSE-GATE",
  PrivacyLevelTransitions: "DQ-PRIV-LEVELS",
  PrivacyAccountSwitch: "DQ-PRIV-SWITCH",
  LifecycleService: "DQ-LIFE-SERVICE",
  LifecycleUpgrade: "DQ-LIFE-UPGRADE",
  LifecycleLocalFailures: "DQ-LIFE-LOCAL-FAILURES",
  LifecycleInterruptedSetup: "DQ-LIFE-INTERRUPTED-SETUP",
  LifecyclePauseResume: "DQ-LIFE-PAUSE-RESUME",
  ParityHarnessEvents: "DQ-PAR-HARNESS-EVENTS",
  ParityLocalControls: "DQ-PAR-LOCAL-CONTROLS",
  ParityMeshMcp: "DQ-PAR-MESH-MCP",
  ParityConfigRobustness: "DQ-PAR-CONFIG-ROBUSTNESS",
  ParityCloudPayloads: "DQ-PAR-CLOUD-PAYLOADS",
  OnboardingInstall: "DQ-ONB-INSTALL",
  OnboardingAccountBranches: "DQ-ONB-ACCOUNT-BRANCHES",
  OnboardingBrowserless: "DQ-ONB-BROWSERLESS",
  OnboardingDurableAccess: "DQ-ONB-DURABLE-ACCESS",
  OnboardingFailures: "DQ-ONB-FAILURES",
} as const;
export type DaemonScenario =
  (typeof DaemonScenario)[keyof typeof DaemonScenario];

export type DaemonScenarioEntry = {
  owner: DaemonParityTicket;
  basis: string;
  platforms: readonly DaemonPlatform[];
};

const ALL_PLATFORMS = Object.values(DaemonPlatform);
const Q = DaemonParityTicket;

export const DAEMON_SCENARIOS: Record<DaemonScenario, DaemonScenarioEntry> = {
  [DaemonScenario.ReleaseSmoke]: {
    owner: Q.ReleaseCandidate,
    basis: "t10@v1#AC-002",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.PrivacyEgressInventory]: {
    owner: Q.PrivacyQualification,
    basis: "t12@v1#AC-001",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.PrivacyParseGate]: {
    owner: Q.PrivacyQualification,
    basis: "t12@v1#AC-002",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.PrivacyLevelTransitions]: {
    owner: Q.PrivacyQualification,
    basis: "t12@v1#AC-003",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.PrivacyAccountSwitch]: {
    owner: Q.PrivacyQualification,
    basis: "t12@v1#AC-004",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.LifecycleService]: {
    owner: Q.LifecycleQualification,
    basis: "t13@v1#AC-001",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.LifecycleUpgrade]: {
    owner: Q.LifecycleQualification,
    basis: "t13@v1#AC-002",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.LifecycleLocalFailures]: {
    owner: Q.LifecycleQualification,
    basis: "t13@v1#AC-003",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.LifecycleInterruptedSetup]: {
    owner: Q.LifecycleQualification,
    basis: "t13@v1#AC-004",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.LifecyclePauseResume]: {
    owner: Q.LifecycleQualification,
    basis: "t13@v1#AC-005",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.ParityHarnessEvents]: {
    owner: Q.ParityQualification,
    basis: "t14@v1#AC-001",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.ParityLocalControls]: {
    owner: Q.ParityQualification,
    basis: "t14@v1#AC-002",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.ParityMeshMcp]: {
    owner: Q.ParityQualification,
    basis: "t14@v1#AC-003",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.ParityConfigRobustness]: {
    owner: Q.ParityQualification,
    basis: "t14@v1#AC-004",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.ParityCloudPayloads]: {
    owner: Q.ParityQualification,
    basis: "t14@v1#AC-005",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.OnboardingInstall]: {
    owner: Q.OnboardingQualification,
    basis: "t15@v1#AC-001",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.OnboardingAccountBranches]: {
    owner: Q.OnboardingQualification,
    basis: "t15@v1#AC-002",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.OnboardingBrowserless]: {
    owner: Q.OnboardingQualification,
    basis: "t15@v1#AC-003",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.OnboardingDurableAccess]: {
    owner: Q.OnboardingQualification,
    basis: "t15@v1#AC-004",
    platforms: ALL_PLATFORMS,
  },
  [DaemonScenario.OnboardingFailures]: {
    owner: Q.OnboardingQualification,
    basis: "t15@v1#AC-005",
    platforms: ALL_PLATFORMS,
  },
};
