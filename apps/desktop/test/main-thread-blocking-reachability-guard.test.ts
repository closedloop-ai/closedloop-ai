import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  type BlockingSinks,
  type DerivedSinkLabel,
  DYNAMIC_SINK,
  derivedSink,
  findBlockingHops,
  type HopFinding,
  HopRule,
  Loader,
} from "./helpers/main-thread-blocking-reachability.js";
import {
  HOP_FIXTURES,
  INDIRECT_FIXTURES,
} from "./helpers/main-thread-hop-fixtures.js";
import {
  createMainProgram,
  displayClosure,
  type MainProgram,
  runtimeClosure,
} from "./helpers/main-thread-program-closure.js";

const desktopDir = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);
const SRC_DIR = path.join(desktopDir, "src");
const TSCONFIG = path.join(desktopDir, "tsconfig.json");
const MAIN_ENTRY = path.join(SRC_DIR, "main/index.ts");
const PROGRAM_TIMEOUT_MS = 300_000;

const SyncChild = {
  Exec: "execSync",
  ExecFile: "execFileSync",
  Spawn: "spawnSync",
} as const;

const Sink = {
  ...SyncChild,
  KeychainCached: "hasKeychainCredentialCached",
  DetectBilling: "detectBillingMode",
  ResolveBilling: "resolveBillingMode",
  ResolveBillingRow: "resolveBillingModeForRow",
  ClaudePath: "getResolvedClaudePath",
  ShellPathSync: "getShellPathSync",
  LoginShellSync: "resolveBinaryFromLoginShellSync",
} as const;
type Sink = (typeof Sink)[keyof typeof Sink];

const KEYCHAIN_MODULE = "main/cost/anthropic-keychain.ts";
const BILLING_DETECTOR = "main/cost/billing-mode-detector.ts";
const ROW_RESOLUTION = "main/agent-sync/agent-session-token-cost-resolution.ts";
const BINARY_OVERRIDES = "server/operations/binary-path-overrides.ts";
const SHELL_PATH = "server/shell-path.ts";
const PACK_SCANNER = "main/packs/pack-scanner.ts";

const BLOCKING_SINKS: BlockingSinks = {
  builtin: { child_process: Object.values(SyncChild) },
  project: {
    [KEYCHAIN_MODULE]: [Sink.KeychainCached],
    [BILLING_DETECTOR]: [Sink.DetectBilling, Sink.ResolveBilling],
    [ROW_RESOLUTION]: [Sink.ResolveBillingRow],
    [BINARY_OVERRIDES]: [Sink.ClaudePath],
    [SHELL_PATH]: [Sink.ShellPathSync, Sink.LoginShellSync],
  },
};

type SiteKey = {
  file: string;
  enclosing: string;
  sink: Sink | DerivedSinkLabel;
};

type AllowedSite = SiteKey & { reason: string };

const SHELL_PATH_REASON =
  "backs getShellPathSync, the documented synchronous twin (source-gate allowlist)";
const KEYCHAIN_REASON =
  "synchronous for the db-host store worker only (source-gate allowlist)";
const PACK_SCAN_REASON = "pack-scan utilityProcess and its db-host fallback";
const PACK_SCANNER_SEAM_REASON =
  "test seam: `_internals` (pack-scanner.ts:1224) is read only by test suites, its detectors only by test/pack-scanner-catalog-detectors.test.ts, outside the main closure; `_internals` is itself a derived sink, so a main-closure use is still flagged";

const ALLOWED_SITES: readonly AllowedSite[] = [
  {
    file: SHELL_PATH,
    enclosing: "resolveShellPathFromShellSync",
    sink: Sink.ExecFile,
    reason: SHELL_PATH_REASON,
  },
  {
    file: SHELL_PATH,
    enclosing: "getShellPathSync",
    sink: derivedSink(SHELL_PATH, "resolveShellPathFromShellSync"),
    reason: SHELL_PATH_REASON,
  },
  {
    file: KEYCHAIN_MODULE,
    enclosing: "securityItemExists",
    sink: Sink.ExecFile,
    reason: KEYCHAIN_REASON,
  },
  {
    file: KEYCHAIN_MODULE,
    enclosing: "realProbeDeps",
    sink: derivedSink(KEYCHAIN_MODULE, "securityItemExists"),
    reason: KEYCHAIN_REASON,
  },
  {
    file: KEYCHAIN_MODULE,
    enclosing: "hasKeychainCredentialCached",
    sink: derivedSink(KEYCHAIN_MODULE, "realProbeDeps"),
    reason: KEYCHAIN_REASON,
  },
  {
    file: SHELL_PATH,
    enclosing: "resolveBinaryFromLoginShellSync",
    sink: Sink.ShellPathSync,
    reason: "the synchronous binary resolver's own definition",
  },
  {
    file: BINARY_OVERRIDES,
    enclosing: "getResolvedClaudePath",
    sink: Sink.LoginShellSync,
    reason: "the synchronous claude resolver's own definition",
  },
  {
    file: BILLING_DETECTOR,
    enclosing: "realDeps",
    sink: Sink.KeychainCached,
    reason: "the synchronous detector's Keychain dependency",
  },
  {
    file: BILLING_DETECTOR,
    enclosing: "detectBillingMode",
    sink: derivedSink(BILLING_DETECTOR, "realDeps"),
    reason: "the synchronous detector's Keychain dependency",
  },
  {
    file: BILLING_DETECTOR,
    enclosing: "resolveBillingMode",
    sink: Sink.DetectBilling,
    reason: "the synchronous resolver's own definition",
  },
  {
    file: ROW_RESOLUTION,
    enclosing: "resolveBillingModeForRow",
    sink: Sink.ResolveBilling,
    reason: "the synchronous row resolver's own definition",
  },
  {
    file: PACK_SCANNER,
    enclosing: "detectBinaryTool",
    sink: Sink.LoginShellSync,
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "detectClaudeCodeRouter",
    sink: Sink.LoginShellSync,
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "detectRtk",
    sink: derivedSink(PACK_SCANNER, "detectBinaryTool"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "CATALOG_ADAPTERS",
    sink: derivedSink(PACK_SCANNER, "detectClaudeCodeRouter"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "CATALOG_ADAPTERS",
    sink: derivedSink(PACK_SCANNER, "detectRtk"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "runCatalogDetectorAdapters",
    sink: derivedSink(PACK_SCANNER, "CATALOG_ADAPTERS"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "computePackScan",
    sink: derivedSink(PACK_SCANNER, "runCatalogDetectorAdapters"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "runPackScanner",
    sink: derivedSink(PACK_SCANNER, "computePackScan"),
    reason: PACK_SCAN_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "_internals",
    sink: derivedSink(PACK_SCANNER, "detectClaudeCodeRouter"),
    reason: PACK_SCANNER_SEAM_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "_internals",
    sink: derivedSink(PACK_SCANNER, "detectRtk"),
    reason: PACK_SCANNER_SEAM_REASON,
  },
  {
    file: PACK_SCANNER,
    enclosing: "_internals",
    sink: derivedSink(PACK_SCANNER, "detectBinaryTool"),
    reason: PACK_SCANNER_SEAM_REASON,
  },
];

const KNOWN_MAIN_THREAD_MODULES = [
  "main/startup.ts",
  "main/telemetry/gen-ai-request-telemetry.ts",
  PACK_SCANNER,
  KEYCHAIN_MODULE,
  SHELL_PATH,
  "packages/api/src/types/session-status.ts",
] as const;

function siteKey(site: {
  file: string;
  enclosing: string;
  sink: string;
}): string {
  return `${site.file} ${site.enclosing} ${site.sink}`;
}

function allowedBy(
  sites: readonly SiteKey[]
): (finding: HopFinding) => boolean {
  const keys = new Set(sites.map(siteKey));
  return (finding) => keys.has(siteKey(finding));
}

function guardViolations(
  findings: readonly HopFinding[],
  allowed: readonly AllowedSite[]
): string[] {
  const isAllowed = allowedBy(allowed);
  const foundKeys = new Set(findings.map(siteKey));
  return [
    ...findings
      .filter((finding) => !isAllowed(finding))
      .map(
        (finding) =>
          `${finding.file}:${finding.line} ${finding.enclosing} reaches ${finding.sink} (${finding.rule})`
      ),
    ...allowed
      .filter((site) => !foundKeys.has(siteKey(site)))
      .map((site) => `stale allow-table entry: ${siteKey(site)}`),
  ];
}

let mainProgram: MainProgram | undefined;

function realMainProgram(): MainProgram {
  mainProgram ??= createMainProgram({
    tsconfigPath: TSCONFIG,
    srcDir: SRC_DIR,
    entries: [MAIN_ENTRY],
  });
  return mainProgram;
}

const FIXTURE_DIR = path.join(SRC_DIR, "main/__hop_fixture__");
const FIXTURE_PREFIX = "main/__hop_fixture__/";
const FIXTURE_ENTRY = path.join(FIXTURE_DIR, "index.ts");
const FIXTURE_WORKER = path.join(FIXTURE_DIR, "w.ts");
const ALLOWED_WRAPPER = `${FIXTURE_PREFIX}allowed-wrapper.ts`;
const INTERNALS_SEAM = `${FIXTURE_PREFIX}internals-seam.ts`;

const FIXTURE_MODULES = { ...HOP_FIXTURES, ...INDIRECT_FIXTURES };

const FIXTURE_ALLOWED_SITES: readonly SiteKey[] = [
  { file: ALLOWED_WRAPPER, enclosing: "probe", sink: Sink.ExecFile },
  {
    file: ALLOWED_WRAPPER,
    enclosing: "scan",
    sink: derivedSink(ALLOWED_WRAPPER, "probe"),
  },
  { file: INTERNALS_SEAM, enclosing: "detectBinaryTool", sink: Sink.ExecFile },
  {
    file: INTERNALS_SEAM,
    enclosing: "_internals",
    sink: derivedSink(INTERNALS_SEAM, "detectBinaryTool"),
  },
];

const FIXTURE_OVERLAY: ReadonlyMap<string, string> = new Map([
  [FIXTURE_ENTRY, 'await import("./startup.js");\nexport {};'],
  [
    path.join(FIXTURE_DIR, "startup.ts"),
    [
      ...Object.keys(HOP_FIXTURES).map(
        (file) => `import "./${file.replace(".ts", ".js")}";`
      ),
      'export const workerUrl = new URL("./w.js", import.meta.url);',
    ].join("\n"),
  ],
  [
    FIXTURE_WORKER,
    'import { execFileSync } from "node:child_process";\nexport const run = (): unknown => execFileSync("ls");',
  ],
  ...Object.entries(FIXTURE_MODULES).map(([file, lines]): [string, string] => [
    path.join(FIXTURE_DIR, file),
    lines.join("\n"),
  ]),
]);

function fixtureFindings(): {
  findings: string[];
  closure: Set<string>;
} {
  const fixture = createMainProgram({
    tsconfigPath: TSCONFIG,
    srcDir: SRC_DIR,
    entries: [
      FIXTURE_ENTRY,
      FIXTURE_WORKER,
      path.join(FIXTURE_DIR, "required-only.ts"),
      ...Object.keys(BLOCKING_SINKS.project).map((file) =>
        path.join(SRC_DIR, file)
      ),
    ],
    overlay: FIXTURE_OVERLAY,
  });
  const closure = runtimeClosure(fixture, FIXTURE_ENTRY);
  const isAllowed = allowedBy([...ALLOWED_SITES, ...FIXTURE_ALLOWED_SITES]);
  const findings = findBlockingHops(fixture, closure, BLOCKING_SINKS, isAllowed)
    .filter((finding) => finding.file.startsWith(FIXTURE_PREFIX))
    .map(
      (finding) =>
        `${finding.file.slice(FIXTURE_PREFIX.length)} ${finding.rule} ${finding.sink}`
    );
  return { findings, closure: displayClosure(fixture, closure) };
}

describe("main-thread blocking-call reachability", () => {
  test("every untyped hop and every caller of an allowed wrapper is reported, and the safe shapes and new URL workers are not", {
    timeout: PROGRAM_TIMEOUT_MS,
  }, () => {
    const { findings, closure } = fixtureFindings();

    assert.deepEqual(findings, [
      `allowed-wrapper.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `allowed-wrapper.ts ${HopRule.DerivedReference} ${derivedSink(ALLOWED_WRAPPER, "probe")}`,
      `any-alias.ts ${HopRule.SinkReference} ${Sink.Spawn}`,
      `builtin-cast.ts ${HopRule.SinkModuleLoad} node:child_process`,
      `builtin-computed.ts ${HopRule.DynamicSpecifier} ${DYNAMIC_SINK}`,
      `cast-namespace.ts ${HopRule.NamespaceEscape} node:child_process`,
      `computed-key.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `default-import.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `default-import.ts ${HopRule.NamespaceEscape} node:child_process`,
      `destructure.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `destructure.ts ${HopRule.NamespaceEscape} node:child_process`,
      `destructured-require.ts ${HopRule.SinkModuleLoad} node:child_process`,
      `dynamic-load.ts ${HopRule.SinkModuleLoad} node:child_process`,
      `dynamic-load.ts ${HopRule.SinkModuleLoad} node:child_process`,
      `element-literal.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `import-equals-only.ts ${HopRule.SinkReference} ${Sink.Exec}`,
      `internals-consumer.ts ${HopRule.DerivedReference} ${derivedSink(INTERNALS_SEAM, "_internals")}`,
      `internals-seam.ts ${HopRule.SinkReference} ${Sink.ExecFile}`,
      `internals-seam.ts ${HopRule.DerivedReference} ${derivedSink(INTERNALS_SEAM, "detectBinaryTool")}`,
      `keychain-namespace.ts ${HopRule.NamespaceEscape} ${KEYCHAIN_MODULE}`,
      `module-require.ts ${HopRule.SinkModuleLoad} child_process`,
      `named-consumer.ts ${HopRule.SinkReference} ${Sink.KeychainCached}`,
      `reexported-only.ts ${HopRule.SinkReference} ${Sink.Exec}`,
      `require-alias.ts ${HopRule.LoaderEscape} ${Loader.Require}`,
      `required-only.ts ${HopRule.SinkReference} ${Sink.Exec}`,
      `shorthand-namespace.ts ${HopRule.NamespaceEscape} node:child_process`,
      `star-consumer.ts ${HopRule.NamespaceEscape} ${FIXTURE_PREFIX}star-barrel.ts`,
      `unknown-specifier.ts ${HopRule.DynamicSpecifier} ${DYNAMIC_SINK}`,
      `wrapper-consumer.ts ${HopRule.DerivedReference} ${derivedSink(ALLOWED_WRAPPER, "scan")}`,
    ]);
    assert.deepEqual(
      Object.keys(INDIRECT_FIXTURES).filter(
        (file) => !closure.has(`${FIXTURE_PREFIX}${file}`)
      ),
      [],
      "the walk lost a module reached only through a re-export, require() or import = require()"
    );
    assert.ok(closure.has(`${FIXTURE_PREFIX}negative.ts`));
    assert.ok(closure.has(KEYCHAIN_MODULE), "the walk lost a real module");
    assert.ok(
      !closure.has(`${FIXTURE_PREFIX}w.ts`),
      "a new URL worker was walked as an import"
    );
  });

  test("the verdict fails an unlisted finding and a stale allow-table entry", () => {
    const [kept, stale] = ALLOWED_SITES;
    assert.ok(kept && stale);
    const findings: HopFinding[] = [
      { ...kept, rule: HopRule.SinkReference, line: 130 },
      {
        file: "main/startup.ts",
        enclosing: "run",
        sink: KEYCHAIN_MODULE,
        rule: HopRule.NamespaceEscape,
        line: 12,
      },
    ];

    assert.deepEqual(guardViolations(findings, [kept, stale]), [
      `main/startup.ts:12 run reaches ${KEYCHAIN_MODULE} (${HopRule.NamespaceEscape})`,
      `stale allow-table entry: ${siteKey(stale)}`,
    ]);
  });

  test("the main-process closure follows import() and workspace packages to known main-thread modules", {
    timeout: PROGRAM_TIMEOUT_MS,
  }, () => {
    const main = realMainProgram();
    const closure = displayClosure(main, runtimeClosure(main, MAIN_ENTRY));

    assert.deepEqual(
      KNOWN_MAIN_THREAD_MODULES.filter((file) => !closure.has(file)),
      [],
      "the closure walk lost main-thread modules"
    );
  });

  test("the main-process closure reaches a blocking call only where the allow table says", {
    timeout: PROGRAM_TIMEOUT_MS,
  }, () => {
    const main = realMainProgram();
    const findings = findBlockingHops(
      main,
      runtimeClosure(main, MAIN_ENTRY),
      BLOCKING_SINKS,
      allowedBy(ALLOWED_SITES)
    );

    assert.deepEqual(
      guardViolations(findings, ALLOWED_SITES),
      [],
      "A synchronous child process on the Electron main thread freezes every window, IPC reply and timer until it exits (ISS-6132)."
    );
  });
});
