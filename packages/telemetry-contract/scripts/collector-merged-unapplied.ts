import {
  artifactVendoringDeclared,
  CollectorArtifactVendoring,
  declaredArtifactVendoring,
  isRegisteredArtifact,
} from "./collector-artifact-vendoring";
import {
  type CollectorGuardFinding,
  CollectorVendoringLedgerPath,
  classifyReasonedSubjects,
  isRecord,
  isStringArray,
} from "./collector-codegen-common";

export const MergedUnappliedField = "mergedUnapplied" as const;

const APPLY_HINT = `Remove the entry from "${MergedUnappliedField}" in ${CollectorVendoringLedgerPath} once the apply has landed and a human has re-read the running collector — nothing in this repo can observe that hop (ISS-9694).`;

const SHAPE_HINT = `"${MergedUnappliedField}" maps each subject — an attribute key from "vendoredKeys", or a \`collector/\` artifact path declared "${CollectorArtifactVendoring.Vendored}" in "artifactVendoring" — to a reason naming the infrastructure merge and, REQUIRED and checked, the ticket that owns its apply as an \`ISS-<number>\` reference.`;

export function parseMergedUnapplied(
  ledgerSource: string,
  findings: CollectorGuardFinding[]
): ReadonlyMap<string, string> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(ledgerSource);
  } catch {
    return undefined;
  }

  const field = isRecord(parsed) ? parsed[MergedUnappliedField] : undefined;
  if (field === undefined) {
    return new Map();
  }
  if (!isRecord(field)) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `"${MergedUnappliedField}" must be an object, so each merged-but-unapplied subject carries the apply that closes it. ${SHAPE_HINT}`,
    });
    return undefined;
  }

  const classified = classifyReasonedSubjects(field);

  if (classified.unreasoned.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Merged-but-unapplied subject(s) with no stated reason, so nothing says which apply closes them: ${classified.unreasoned.join(", ")}. ${SHAPE_HINT}`,
    });
  }

  if (classified.unrouted.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Merged-but-unapplied subject(s) whose reason names no apply ticket, so the standing warning they print every run routes nowhere: ${classified.unrouted.join(", ")}. ${SHAPE_HINT}`,
    });
  }

  return classified.routed;
}

export function evaluateMergedUnapplied(
  ledgerSource: string
): CollectorGuardFinding[] {
  const findings: CollectorGuardFinding[] = [];
  const entries = parseMergedUnapplied(ledgerSource, findings);
  if (!entries) {
    return findings;
  }

  const vendored = vendoredKeySet(ledgerSource);
  if (!vendored) {
    return findings;
  }

  const artifactsReadable = artifactVendoringDeclared(ledgerSource);
  const undeclared = [...entries.keys()]
    .filter(
      (subject) =>
        !isDeclaredVendored(subject, vendored, {
          artifactsReadable,
          ledgerSource,
        })
    )
    .sort();
  if (undeclared.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Merged-but-unapplied subject(s) the ledger does not declare vendored, so this file states the deployed template both carries and lacks them: ${undeclared.join(", ")}. A subject is only "merged, apply queued" once it is in "vendoredKeys" (or "${CollectorArtifactVendoring.Vendored}" in "artifactVendoring") — move it there, or drop the "${MergedUnappliedField}" entry.`,
    });
  }

  return findings;
}

export function mergedUnappliedWarnings(ledgerSource: string): string[] {
  const entries = parseMergedUnapplied(ledgerSource, []);
  if (!entries) {
    return [];
  }

  return [...entries.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([subject, reason]) =>
        `Merged into the infrastructure template but NOT yet applied, so the RUNNING collector does not carry this change yet: ${subject}. ${reason} ${APPLY_HINT}`
    );
}

function isDeclaredVendored(
  subject: string,
  vendoredKeys: ReadonlySet<string>,
  artifacts: { artifactsReadable: boolean; ledgerSource: string }
): boolean {
  if (vendoredKeys.has(subject)) {
    return true;
  }
  if (!isRegisteredArtifact(subject)) {
    return false;
  }
  return (
    !artifacts.artifactsReadable ||
    declaredArtifactVendoring(artifacts.ledgerSource, subject) ===
      CollectorArtifactVendoring.Vendored
  );
}

function vendoredKeySet(ledgerSource: string): ReadonlySet<string> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(ledgerSource);
  } catch {
    return undefined;
  }
  const keys = isRecord(parsed) ? parsed.vendoredKeys : undefined;
  return isStringArray(keys) ? new Set(keys) : undefined;
}
