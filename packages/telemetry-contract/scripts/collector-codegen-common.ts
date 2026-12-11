import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { TelemetryContractPath } from "./telemetry-contract-constants";

export const YAML_SAFE_ATTRIBUTE_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

export function assertYamlSafeKeys(
  keys: readonly string[],
  context: string
): void {
  const unsafe = keys.filter((key) => !YAML_SAFE_ATTRIBUTE_KEY.test(key));
  if (unsafe.length > 0) {
    throw new Error(
      `Telemetry attribute key(s) are not safe to emit as bare scalars in ${context}: ${unsafe.join(", ")}. Quote them in the fragment renderer before adding such keys to the contract.`
    );
  }
}

export function writeGeneratedArtifact(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type CollectorGuardFinding = {
  file: string;
  message: string;
};

export type ConsoleErrorLike = Pick<typeof console, "error">;

export function repoRootAnnotationPath(packageRelativePath: string): string {
  return `${TelemetryContractPath.PackageRoot}/${packageRelativePath}`;
}

const ANNOTATION_PERCENT_PATTERN = /%/g;
const ANNOTATION_CARRIAGE_RETURN_PATTERN = /\r/g;
const ANNOTATION_LINE_FEED_PATTERN = /\n/g;

export function escapeAnnotationData(value: string): string {
  return value
    .replace(ANNOTATION_PERCENT_PATTERN, "%25")
    .replace(ANNOTATION_CARRIAGE_RETURN_PATTERN, "%0D")
    .replace(ANNOTATION_LINE_FEED_PATTERN, "%0A");
}

export function errorAnnotation(file: string, message: string): string {
  return `::error file=${repoRootAnnotationPath(file)}::${escapeAnnotationData(message)}`;
}

export function warningAnnotation(file: string, message: string): string {
  return `::warning file=${repoRootAnnotationPath(file)}::${escapeAnnotationData(message)}`;
}

export const CollectorVendoringLedgerPath =
  "collector/vendoring-state.json" as const;

export function readCommittedArtifact(
  path: string,
  regenerateHint: string,
  stderr: ConsoleErrorLike
): string {
  try {
    return readFileSync(path, "utf-8");
  } catch (error) {
    stderr.error(
      errorAnnotation(
        path,
        `Unable to read committed collector artifact: ${describeError(error)}. ${regenerateHint}`
      )
    );
    return "";
  }
}

export type DiffMessageBuilder = (keys: string[]) => string;

export function diffFindings(
  file: string,
  expected: ReadonlySet<string>,
  actual: ReadonlySet<string>,
  messages: {
    missingMessage: DiffMessageBuilder;
    extraMessage: DiffMessageBuilder;
  }
): CollectorGuardFinding[] {
  const missing = [...expected].filter((key) => !actual.has(key)).sort();
  const extra = [...actual].filter((key) => !expected.has(key)).sort();
  const findings: CollectorGuardFinding[] = [];

  if (missing.length > 0) {
    findings.push({ file, message: messages.missingMessage(missing) });
  }
  if (extra.length > 0) {
    findings.push({ file, message: messages.extraMessage(extra) });
  }

  return findings;
}

export const REASON_TICKET_PATTERN = /\bISS-\d+\b/;

export type ReasonedSubjects = {
  all: Map<string, string>;
  routed: Map<string, string>;
  unreasoned: string[];
  unrouted: string[];
};

export function classifyReasonedSubjects(
  field: Record<string, unknown>
): ReasonedSubjects {
  const all = new Map<string, string>();
  const routed = new Map<string, string>();
  const unreasoned: string[] = [];
  const unrouted: string[] = [];

  for (const [subject, reason] of Object.entries(field)) {
    const stated = typeof reason === "string" ? reason : "";
    all.set(subject, stated);
    if (stated.trim().length === 0) {
      unreasoned.push(subject);
    } else if (REASON_TICKET_PATTERN.test(stated)) {
      routed.set(subject, stated);
    } else {
      unrouted.push(subject);
    }
  }

  return {
    all,
    routed,
    unreasoned: unreasoned.sort(),
    unrouted: unrouted.sort(),
  };
}
