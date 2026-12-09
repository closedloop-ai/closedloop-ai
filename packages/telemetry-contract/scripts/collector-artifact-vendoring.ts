import {
  type CollectorGuardFinding,
  CollectorVendoringLedgerPath,
  describeError,
  diffFindings,
  isRecord,
} from "./collector-codegen-common";

/**
 * Every artifact the collector generators emit, written out by hand.
 *
 * Deliberately NOT derived from the generators' own path constants. A registry
 * computed from the thing it polices cannot detect drift in it: regenerating
 * would move the expectation along with the output and the guard would agree
 * with whatever was produced. The duplication IS the check — a rename in either
 * copy fails "registers exactly the paths the generators write" in
 * `__tests__/collector-artifact-vendoring.test.ts`.
 *
 * This argument covers generator OUTPUTS only. It is not licence to re-declare
 * any other path: the ledger's own path has a canonical owner in
 * `collector-codegen-common.ts` and is imported, not copied.
 */
export const CollectorArtifact = {
  AllowlistManifest: "collector/allowed-attributes.json",
  RedactionFragment: "collector/keyless-telemetry-redaction.yaml",
  PosthogRoutingFragment: "collector/keyless-telemetry-posthog-routing.yaml",
  PosthogIdentityFragment: "collector/keyless-telemetry-posthog-identity.yaml",
  PosthogRoutingManifest: "collector/posthog-product-signals.json",
  PosthogIdentityManifest: "collector/posthog-identity-transform.json",
  TailSamplingFragment: "collector/tail-sampling.yaml",
} as const;
export type CollectorArtifact =
  (typeof CollectorArtifact)[keyof typeof CollectorArtifact];

export const CollectorArtifactVendoring = {
  Vendored: "vendored",
  Pending: "pending",
  RepoOnly: "repoOnly",
  Unknown: "unknown",
} as const;
export type CollectorArtifactVendoring =
  (typeof CollectorArtifactVendoring)[keyof typeof CollectorArtifactVendoring];

const STANDING_WARNING: Record<
  CollectorArtifactVendoring,
  ((path: string) => string) | undefined
> = {
  [CollectorArtifactVendoring.Vendored]: undefined,
  [CollectorArtifactVendoring.RepoOnly]: undefined,
  [CollectorArtifactVendoring.Pending]: (path) =>
    `Collector artifact declared NOT present in the DEPLOYED collector config, so the processor it defines does nothing in production: ${path}. ${vendorHint(path)}`,
  [CollectorArtifactVendoring.Unknown]: (path) =>
    `Collector artifact whose deployment has never been checked, so nothing here can say whether the processor it defines is live: ${path}. Read the deployed collector config and record the result — do not guess a state to silence this. ${vendorHint(path)}`,
};

const VENDORING_VALUES: readonly CollectorArtifactVendoring[] = Object.values(
  CollectorArtifactVendoring
);

const REGISTRY_PATHS: readonly CollectorArtifact[] =
  Object.values(CollectorArtifact);

const LEDGER_FIELD = "artifactVendoring" as const;

const CL_TOFU_COLLECTOR_TEMPLATE = "infrastructure `collector/config.yaml`";

const MANIFEST_NOT_VENDORED = `This manifest is not vendored anywhere — only this repo's own guards read it, which is why its generated header carries no "vendor this" instruction, so "${CollectorArtifactVendoring.RepoOnly}" is the state to record`;

const VENDOR_TARGET: Record<CollectorArtifact, string> = {
  [CollectorArtifact.RedactionFragment]: `Vendor it into ${CL_TOFU_COLLECTOR_TEMPLATE}`,
  [CollectorArtifact.PosthogRoutingFragment]: `Vendor it into the PostHog leg of ${CL_TOFU_COLLECTOR_TEMPLATE}`,
  [CollectorArtifact.PosthogIdentityFragment]: `Vendor it into the PostHog leg of ${CL_TOFU_COLLECTOR_TEMPLATE}`,
  [CollectorArtifact.TailSamplingFragment]: `Vendor it into the TRACES pipeline of ${CL_TOFU_COLLECTOR_TEMPLATE} (FEA-1992)`,
  [CollectorArtifact.AllowlistManifest]: MANIFEST_NOT_VENDORED,
  [CollectorArtifact.PosthogRoutingManifest]: MANIFEST_NOT_VENDORED,
  [CollectorArtifact.PosthogIdentityManifest]: MANIFEST_NOT_VENDORED,
};

const REGISTRY_HINT = `Add it to \`CollectorArtifact\` in scripts/collector-artifact-vendoring.ts and declare its deployment state in "${LEDGER_FIELD}" in ${CollectorVendoringLedgerPath}.`;

const DECLARE_HINT = `Declare it in "${LEDGER_FIELD}" in ${CollectorVendoringLedgerPath} as one of: ${VENDORING_VALUES.join(", ")}.`;

export type CollectorArtifactVendoringInput = {
  presentPaths: readonly string[];
  ledgerSource: string;
};

export function evaluateCollectorArtifactVendoring(
  input: CollectorArtifactVendoringInput
): CollectorGuardFinding[] {
  const findings: CollectorGuardFinding[] = [];
  const parsed = parseArtifactVendoring(input.ledgerSource, findings);
  findings.push(...diskFindings(input.presentPaths));
  if (parsed) {
    findings.push(...ledgerFindings(parsed.mentionedPaths));
  }
  return findings;
}

function diskFindings(
  presentPaths: readonly string[]
): CollectorGuardFinding[] {
  return diffFindings(
    CollectorVendoringLedgerPath,
    new Set<string>(REGISTRY_PATHS),
    new Set(
      presentPaths.filter((path) => path !== CollectorVendoringLedgerPath)
    ),
    {
      missingMessage: (missing) =>
        `Registered collector artifact(s) missing from disk, so the guard would check nothing for them: ${missing.join(", ")}. Regenerate the collector artifacts, or remove the entry from \`CollectorArtifact\` and ${CollectorVendoringLedgerPath} if the artifact was retired.`,
      extraMessage: (extra) =>
        `Generated collector artifact(s) present on disk but not registered, so nothing checks whether they are deployed: ${extra.join(", ")}. ${REGISTRY_HINT}`,
    }
  );
}

function ledgerFindings(
  mentionedPaths: ReadonlySet<string>
): CollectorGuardFinding[] {
  return diffFindings(
    CollectorVendoringLedgerPath,
    new Set<string>(REGISTRY_PATHS),
    mentionedPaths,
    {
      missingMessage: (missing) =>
        `Collector artifact(s) with no declared deployment state, so a green here says nothing about whether they reached the collector: ${missing.join(", ")}. ${DECLARE_HINT}`,
      extraMessage: (extra) =>
        `Ledger declares collector artifact(s) no generator emits (stale): ${extra.join(", ")}. Remove them from "${LEDGER_FIELD}" in ${CollectorVendoringLedgerPath}.`,
    }
  );
}

type ParsedArtifactVendoring = {
  declared: ReadonlyMap<string, CollectorArtifactVendoring>;
  mentionedPaths: ReadonlySet<string>;
};

function parseArtifactVendoring(
  source: string,
  findings: CollectorGuardFinding[]
): ParsedArtifactVendoring | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Vendoring ledger is not valid JSON: ${describeError(error)}.`,
    });
    return undefined;
  }

  const field = isRecord(parsed) ? parsed[LEDGER_FIELD] : undefined;
  if (!isRecord(field)) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Vendoring ledger must define "${LEDGER_FIELD}" as an object mapping each generated collector artifact to its deployment state. ${DECLARE_HINT}`,
    });
    return undefined;
  }

  const declared = new Map<string, CollectorArtifactVendoring>();
  const invalid: string[] = [];
  for (const [path, state] of Object.entries(field)) {
    if (isVendoringState(state)) {
      declared.set(path, state);
    } else {
      invalid.push(path);
    }
  }

  if (invalid.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Collector artifact(s) declared with an unrecognized deployment state: ${invalid.sort().join(", ")}. ${DECLARE_HINT}`,
    });
  }

  return { declared, mentionedPaths: new Set(Object.keys(field)) };
}

function isVendoringState(value: unknown): value is CollectorArtifactVendoring {
  return VENDORING_VALUES.includes(value as CollectorArtifactVendoring);
}

export function collectorArtifactVendoringWarnings(
  ledgerSource: string
): string[] {
  const parsed = parseArtifactVendoring(ledgerSource, []);
  if (!parsed) {
    return [];
  }

  return [...parsed.declared.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([path, state]) => {
      const warn = STANDING_WARNING[state];
      return warn ? [warn(path)] : [];
    });
}

export function declaredArtifactVendoring(
  ledgerSource: string,
  artifact: CollectorArtifact
): CollectorArtifactVendoring | undefined {
  return parseArtifactVendoring(ledgerSource, [])?.declared.get(artifact);
}

export function artifactVendoringDeclared(ledgerSource: string): boolean {
  return parseArtifactVendoring(ledgerSource, []) !== undefined;
}

export function isRegisteredArtifact(
  value: string
): value is CollectorArtifact {
  return (REGISTRY_PATHS as readonly string[]).includes(value);
}

function vendorHint(path: string): string {
  const target = isRegisteredArtifact(path)
    ? VENDOR_TARGET[path]
    : "This path is declared in the ledger but no generator emits it (see the stale finding on the same run), so there is nothing to vendor";
  return `${target}. Then set its "${LEDGER_FIELD}" entry in ${CollectorVendoringLedgerPath}, naming the infrastructure commit in "$vendoredFrom" for a "${CollectorArtifactVendoring.Vendored}".`;
}
