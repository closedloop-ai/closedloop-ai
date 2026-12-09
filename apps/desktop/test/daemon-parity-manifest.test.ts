import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import { McpHarness } from "../src/daemon/mcp/closedloop-mcp-registration.js";
import {
  ClaimCategory,
  DAEMON_PARITY_CLAIMS,
} from "../src/daemon/parity/daemon-parity-claims.js";
import {
  ControlClassification,
  DAEMON_PARITY_CONTROLS,
  DaemonInterfaceState,
} from "../src/daemon/parity/daemon-parity-controls.js";
import {
  DAEMON_HARNESS_MATRIX,
  FlagAuthority,
  HarnessIntegration,
} from "../src/daemon/parity/daemon-parity-harness-matrix.js";
import {
  DAEMON_SCENARIOS,
  DAEMON_SUPPORTED_PLATFORMS,
  DAEMON_UNSUPPORTED_PLATFORM_CLAIMS,
  DaemonServiceScope,
} from "../src/daemon/parity/daemon-parity-platforms.js";
import {
  DAEMON_PARITY_REQUIREMENTS,
  Prd869Section,
} from "../src/daemon/parity/daemon-parity-requirements.js";
import {
  DAEMON_PARITY_MANIFEST_VERSION,
  DAEMON_PARITY_OPEN_QUESTIONS,
  DAEMON_PARITY_SOURCE,
  DAEMON_PARITY_TICKETS,
  DAEMON_PRIOR_DELIVERY,
  DaemonParityTicket,
  PriorDeliveryRole,
} from "../src/daemon/parity/daemon-parity-tickets.js";
import { CLAUDE_LIVE_HOOK_ENABLED } from "../src/main/agent-monitor/claude-live-hook-flag.js";
import {
  VERSION as CODEX_WAKE_VERSION,
  supportsSessionMeshCodexWake,
} from "../src/main/session-mesh/session-mesh-codex-wake.js";
import {
  VERSION as HARNESS_VERSION,
  supportsSessionMeshAsyncHooks,
  supportsSessionMeshGrokHooks,
  supportsSessionMeshIdleWake,
} from "../src/main/session-mesh/session-mesh-harness-support.js";
import { FLAG_KEYS } from "../src/shared/feature-flags.js";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".."
);

const ACCEPTANCE_ID = /^t\d{2}@v1#AC-\d{3}$/;

const SOURCE_WITNESS = {
  prd: "PRD-869",
  prdVersion: 2,
  auditedMainSha: "10adfc61d26d64e45d130da73e8b35e09ed17e30",
};

const MESH_HOOK_EVENTS = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SessionEnd",
  "SubagentStart",
  "SubagentStop",
];

const FROZEN_EVENTS: Record<string, string[]> = {
  "claude.live-capture-hooks": [
    "PreToolUse",
    "PostToolUse",
    "Stop",
    "SubagentStop",
    "Notification",
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
  ],
  "claude.mesh-hooks": MESH_HOOK_EVENTS,
  "claude.mesh-idle-wake": ["CwdChanged", "FileChanged"],
  "codex.mesh-hooks": MESH_HOOK_EVENTS,
  "grok.mesh-hooks": MESH_HOOK_EVENTS,
};

const TICKET_WITNESS: Record<string, { alias: string; acceptance: number }> = {
  "ISS-15237": { alias: "t01", acceptance: 5 },
  "ISS-15238": { alias: "t02", acceptance: 5 },
  "ISS-15239": { alias: "t05", acceptance: 5 },
  "ISS-15240": { alias: "t06", acceptance: 5 },
  "ISS-15241": { alias: "t09", acceptance: 5 },
  "ISS-15242": { alias: "t03", acceptance: 5 },
  "ISS-15243": { alias: "t04", acceptance: 5 },
  "ISS-15244": { alias: "t07", acceptance: 5 },
  "ISS-15245": { alias: "t08", acceptance: 6 },
  "ISS-15246": { alias: "t10", acceptance: 5 },
  "ISS-15247": { alias: "t12", acceptance: 6 },
  "ISS-15248": { alias: "t13", acceptance: 6 },
  "ISS-15249": { alias: "t14", acceptance: 6 },
  "ISS-15250": { alias: "t15", acceptance: 6 },
  "ISS-15251": { alias: "t11", acceptance: 6 },
  "ISS-15252": { alias: "t16", acceptance: 6 },
};

const PRD_REQUIREMENT_WITNESS = [
  "outcome-and-product-contract",
  "evidence-baseline-and-current-readiness",
  "intended-customer-journey",
  "existing-implementation-to-leverage",
  "required-work-account-and-organization-continuity",
  "required-work-hooks-and-integration-parity",
  "synchronization-choices-and-consent-requirements",
  "installation-lifecycle-and-support-experience",
  "delivery-work-packages",
  "launch-acceptance-and-proof",
  "adversarial-review-findings-and-fixes",
  "implementation-sources",
  "J1",
  "J2",
  "J3",
  "J4",
  "J5",
  "J6",
  "J7",
  "J8",
  "WP1",
  "WP2",
  "WP3",
  "WP4",
  "F1",
  "F2",
  "F3",
  "F4",
];

const REQUIRED_CONTROLS = [
  "live-capture-hooks",
  "collect-claude",
  "collect-cursor",
  "collect-copilot",
  "collect-grok",
  "data-sync-level",
  "pause-resume",
  "cloud-connection",
];

const REQUIRED_HARNESS_ROWS = [
  "claude.live-capture-hooks",
  "claude.mesh-hooks",
  "claude.mesh-idle-wake",
  "codex.mesh-hooks",
  "codex.otel-config",
  "grok.mesh-hooks",
  "codex.mesh-app-server-wake",
  "grok.mesh-app-server-wake",
  "claude.mesh-command-pack",
  "codex.mesh-command-pack",
  "grok.mesh-command-pack",
];

const VERSION_GATES: Record<
  string,
  { accepts: (version: string) => boolean; pattern: RegExp }
> = {
  "claude.mesh-hooks": {
    accepts: (version) => supportsSessionMeshAsyncHooks("claude", version),
    pattern: HARNESS_VERSION,
  },
  "claude.mesh-idle-wake": {
    accepts: supportsSessionMeshIdleWake,
    pattern: HARNESS_VERSION,
  },
  "codex.mesh-hooks": {
    accepts: (version) => supportsSessionMeshAsyncHooks("codex", version),
    pattern: HARNESS_VERSION,
  },
  "grok.mesh-hooks": {
    accepts: supportsSessionMeshGrokHooks,
    pattern: HARNESS_VERSION,
  },
  "codex.mesh-app-server-wake": {
    accepts: supportsSessionMeshCodexWake,
    pattern: CODEX_WAKE_VERSION,
  },
  "grok.mesh-app-server-wake": {
    accepts: supportsSessionMeshGrokHooks,
    pattern: HARNESS_VERSION,
  },
};

const IN_RANGE_VERDICTS = {
  probesParse: true,
  atMinimum: true,
  belowMinimum: false,
  topOfMajor: true,
  aboveMajor: false,
};

const LINEAGE_WITNESS: Record<string, PriorDeliveryRole> = {
  "ISS-13458": PriorDeliveryRole.Distribution,
  "ISS-13459": PriorDeliveryRole.Parity,
  "ISS-14073": PriorDeliveryRole.Mesh,
  "PR #10294": PriorDeliveryRole.McpAndStubParity,
};

const tickets = Object.values(DaemonParityTicket).map(
  (ticket) => [ticket, DAEMON_PARITY_TICKETS[ticket]] as const
);
const scenarioIds = new Set(Object.keys(DAEMON_SCENARIOS));

describe("daemon parity manifest (ISS-15237)", () => {
  it("is versioned and pinned to its PRD revision and audited main", () => {
    expect(Number.isInteger(DAEMON_PARITY_MANIFEST_VERSION)).toBe(true);
    expect(DAEMON_PARITY_MANIFEST_VERSION).toBeGreaterThan(0);
    expect(DAEMON_PARITY_SOURCE).toEqual(SOURCE_WITNESS);
  });

  it("owns every child acceptance criterion under exactly one ticket", () => {
    expect(Object.keys(DAEMON_PARITY_TICKETS).sort()).toEqual(
      Object.keys(TICKET_WITNESS).sort()
    );
    const seen = new Map<string, string>();
    for (const [ticket, entry] of tickets) {
      const witness = TICKET_WITNESS[ticket];
      expect(entry.alias, ticket).toBe(witness.alias);
      const expected = Array.from(
        { length: witness.acceptance },
        (_, index) =>
          `${witness.alias}@v1#AC-${String(index + 1).padStart(3, "0")}`
      );
      expect(entry.acceptance, ticket).toEqual(expected);
      for (const id of entry.acceptance) {
        expect(id).toMatch(ACCEPTANCE_ID);
        expect(seen.get(id), id).toBeUndefined();
        seen.set(id, ticket);
      }
    }
  });

  it("declares an acyclic dependency graph over known tickets", () => {
    expect(findCycle()).toBeNull();
    for (const [ticket, entry] of tickets) {
      for (const dependency of entry.needsFirst) {
        expect(dependency, ticket).not.toBe(ticket);
        expect(DAEMON_PARITY_TICKETS[dependency], ticket).toBeDefined();
      }
    }
  });

  it("maps every PRD-869 requirement to exactly one owner with an owned basis", () => {
    const ids = DAEMON_PARITY_REQUIREMENTS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of PRD_REQUIREMENT_WITNESS) {
      expect(
        ids.filter((candidate) => candidate === id),
        id
      ).toHaveLength(1);
    }
    for (const section of Object.values(Prd869Section)) {
      expect(ids, section).toContain(section);
    }
    for (const row of DAEMON_PARITY_REQUIREMENTS) {
      expect(DAEMON_PARITY_TICKETS[row.owner].acceptance, row.id).toContain(
        row.basis
      );
    }
    const owners = new Set(DAEMON_PARITY_REQUIREMENTS.map((row) => row.owner));
    for (const [ticket] of tickets) {
      expect(owners.has(ticket), ticket).toBe(true);
    }
  });

  it("cites only source paths that exist at HEAD", () => {
    const missing = citedPaths().filter(
      (cited) => !existsSync(path.join(repoRoot, cited))
    );
    expect(missing).toEqual([]);
  });

  it("cites only paths the desktop lane's path filter re-runs this suite for", () => {
    const filter = desktopPathFilter();
    expect(filter.length).toBeGreaterThan(0);
    expect(
      citedPaths().filter(
        (cited) => !filter.some((glob) => path.matchesGlob(cited, glob))
      )
    ).toEqual([]);
  });

  it("inventories every claim category with a known proof scenario", () => {
    const ids = DAEMON_PARITY_CLAIMS.map((claim) => claim.id);
    expect(new Set(ids).size).toBe(ids.length);
    const categories = new Set(
      DAEMON_PARITY_CLAIMS.map((claim) => claim.category)
    );
    expect([...categories].sort()).toEqual(Object.values(ClaimCategory).sort());
    for (const claim of DAEMON_PARITY_CLAIMS) {
      expect(scenarioIds.has(claim.realSurfaceProof), claim.id).toBe(true);
      expect(claim.sources.length, claim.id).toBeGreaterThan(0);
    }
  });

  it("classifies every Desktop local control and keeps central flags out of preferences", () => {
    const ids = DAEMON_PARITY_CONTROLS.map((control) => control.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(REQUIRED_CONTROLS));
    expect(
      DAEMON_PARITY_CONTROLS.filter((control) => !isControlClassified(control))
    ).toEqual([]);
    for (const control of DAEMON_PARITY_CONTROLS) {
      if (control.settingKey !== null) {
        expect(FLAG_KEYS.has(control.settingKey), control.id).toBe(true);
      }
    }
    for (const key of centralFlagKeys()) {
      expect(FLAG_KEYS.has(key), key).toBe(false);
    }
    for (const control of DAEMON_PARITY_CONTROLS) {
      expect(control.centralGates ?? [], control.id).not.toContain(
        control.settingKey
      );
    }
  });

  it("freezes the harness, version, flag and event matrix", () => {
    const ids = DAEMON_HARNESS_MATRIX.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(REQUIRED_HARNESS_ROWS));
    const mcpHarnesses = DAEMON_HARNESS_MATRIX.filter(
      (row) => row.integration === HarnessIntegration.McpRegistration
    ).map((row) => row.harness);
    expect(mcpHarnesses.sort()).toEqual(Object.values(McpHarness).sort());
    for (const [id, events] of Object.entries(FROZEN_EVENTS)) {
      const row = DAEMON_HARNESS_MATRIX.find(
        (candidate) => candidate.id === id
      );
      expect([...(row?.events ?? [])].sort(), id).toEqual([...events].sort());
    }
    expect(CLAUDE_LIVE_HOOK_ENABLED).toBe(false);
    for (const row of DAEMON_HARNESS_MATRIX) {
      expect(scenarioIds.has(row.verification), row.id).toBe(true);
      if (row.supportedVersions !== null) {
        expect(
          versionGateVerdicts(row.id, row.supportedVersions),
          row.id
        ).toEqual(IN_RANGE_VERDICTS);
      }
    }
  });

  it("claims only supported per-user macOS and Linux glibc platforms", () => {
    const unsupported = new Set<string>(DAEMON_UNSUPPORTED_PLATFORM_CLAIMS);
    for (const [platform, target] of Object.entries(
      DAEMON_SUPPORTED_PLATFORMS
    )) {
      const parts =
        target.os === "linux"
          ? [target.os, target.arch, target.libc]
          : [target.os, target.arch];
      expect(platform).toBe(parts.join("-"));
      expect(["darwin", "linux"], platform).toContain(target.os);
      expect(["arm64", "x64"], platform).toContain(target.arch);
      expect(target.serviceScope, platform).toBe(DaemonServiceScope.PerUser);
      expect(
        [...parts, target.serviceScope].filter((part) => unsupported.has(part)),
        platform
      ).toEqual([]);
    }
    const supported = new Set(Object.keys(DAEMON_SUPPORTED_PLATFORMS));
    for (const [id, scenario] of Object.entries(DAEMON_SCENARIOS)) {
      expect(scenario.platforms.length, id).toBeGreaterThan(0);
      for (const platform of scenario.platforms) {
        expect(supported.has(platform), id).toBe(true);
      }
      expect(DAEMON_PARITY_TICKETS[scenario.owner].acceptance, id).toContain(
        scenario.basis
      );
    }
  });

  it("records the corrected prior-delivery lineage as evidence", () => {
    for (const [ref, role] of Object.entries(LINEAGE_WITNESS)) {
      expect(
        DAEMON_PRIOR_DELIVERY.filter((entry) => entry.ref === ref).map(
          (entry) => entry.role
        ),
        ref
      ).toEqual([role]);
    }
  });

  it("references every open question from a row", () => {
    const referenced = new Set<string | null>(
      DAEMON_PARITY_CONTROLS.map((control) => control.openQuestion)
    );
    for (const id of Object.keys(DAEMON_PARITY_OPEN_QUESTIONS)) {
      expect(referenced.has(id), id).toBe(true);
    }
  });

  it("names the decision owner of every routed open question", () => {
    const routing = z.object({
      decider: z.string().trim().min(1),
      ruledBy: z.string().trim().min(1),
      ruledOn: z.iso.date(),
      ruling: z.string().trim().min(1),
    });
    for (const question of Object.values(DAEMON_PARITY_OPEN_QUESTIONS)) {
      if (question.routedTo !== null) {
        expect(routing.safeParse(question.routedTo).success, question.id).toBe(
          true
        );
      }
    }
  });
});

function isControlClassified(
  control: (typeof DAEMON_PARITY_CONTROLS)[number]
): boolean {
  switch (control.classification) {
    case ControlClassification.Applicable:
      return (
        control.verification !== null &&
        control.daemonInterfaceState !== DaemonInterfaceState.NotApplicable
      );
    case ControlClassification.VisualOnly:
    case ControlClassification.Retired:
      return control.prdReason !== null;
    case ControlClassification.Unclassified:
      return control.openQuestion !== null;
    default:
      throw new Error(`Unhandled classification for ${control.id}`);
  }
}

function versionGateVerdicts(
  id: string,
  range: { min: string; major: number }
): typeof IN_RANGE_VERDICTS | null {
  const gate = VERSION_GATES[id];
  const below = versionBelow(range.min);
  if (gate === undefined || below === null) {
    return null;
  }
  const probes = {
    atMinimum: range.min,
    belowMinimum: below,
    topOfMajor: `${range.major}.999999.999999`,
    aboveMajor: [range.major + 1, ...range.min.split(".").slice(1)].join("."),
  };
  return {
    probesParse:
      Number(range.min.split(".")[0]) === range.major &&
      Object.values(probes).every((probe) => gate.pattern.test(probe)),
    atMinimum: gate.accepts(probes.atMinimum),
    belowMinimum: gate.accepts(probes.belowMinimum),
    topOfMajor: gate.accepts(probes.topOfMajor),
    aboveMajor: gate.accepts(probes.aboveMajor),
  };
}

function versionBelow(version: string): string | null {
  const [major, minor, patch] = version.split(".").map(Number);
  if (patch > 0) {
    return `${major}.${minor}.${patch - 1}`;
  }
  if (minor > 0) {
    return `${major}.${minor - 1}.999999`;
  }
  return major > 0 ? `${major - 1}.999999.999999` : null;
}

function centralFlagKeys(): string[] {
  return [
    ...DAEMON_HARNESS_MATRIX.flatMap((row) =>
      row.flags
        .filter((flag) => flag.authority === FlagAuthority.Central)
        .map((flag) => flag.key)
    ),
    ...DAEMON_PARITY_CONTROLS.flatMap((control) => control.centralGates ?? []),
  ];
}

function desktopPathFilter(): string[] {
  const workflow = parse(
    readFileSync(path.join(repoRoot, ".github/workflows/pr-test.yml"), "utf8")
  );
  const filters = z
    .object({
      jobs: z.object({
        changes: z.object({
          steps: z.array(
            z.object({
              uses: z.string().optional(),
              with: z.object({ filters: z.string() }).partial().optional(),
            })
          ),
        }),
      }),
    })
    .parse(workflow)
    .jobs.changes.steps.find((step) =>
      step.uses?.includes("dorny/paths-filter")
    )?.with?.filters;
  return z.object({ desktop: z.array(z.string()) }).parse(parse(filters ?? ""))
    .desktop;
}

function citedPaths(): string[] {
  return [
    ...DAEMON_PARITY_CLAIMS.flatMap((claim) => claim.sources),
    ...DAEMON_PARITY_CONTROLS.flatMap((control) => [
      control.desktopSurface,
      ...control.sources,
    ]),
    ...DAEMON_HARNESS_MATRIX.flatMap((row) => row.sources),
    ...Object.values(DAEMON_SUPPORTED_PLATFORMS).flatMap(
      (target) => target.sources
    ),
    ...DAEMON_PRIOR_DELIVERY.flatMap((entry) => entry.evidence),
    ...Object.values(DAEMON_PARITY_OPEN_QUESTIONS).flatMap(
      (question) => question.evidence
    ),
  ];
}

function findCycle(): DaemonParityTicket | null {
  const done = new Set<DaemonParityTicket>();
  const visiting = new Set<DaemonParityTicket>();
  const visit = (ticket: DaemonParityTicket): DaemonParityTicket | null => {
    if (done.has(ticket)) {
      return null;
    }
    if (visiting.has(ticket)) {
      return ticket;
    }
    visiting.add(ticket);
    for (const dependency of DAEMON_PARITY_TICKETS[ticket].needsFirst) {
      const cycle = visit(dependency);
      if (cycle !== null) {
        return cycle;
      }
    }
    visiting.delete(ticket);
    done.add(ticket);
    return null;
  };
  for (const [ticket] of tickets) {
    const cycle = visit(ticket);
    if (cycle !== null) {
      return cycle;
    }
  }
  return null;
}
