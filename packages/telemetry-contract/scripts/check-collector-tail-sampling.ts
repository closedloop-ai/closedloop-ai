import { readFileSync } from "node:fs";
import YAML from "yaml";
import { CollectorTailSamplingPolicy } from "../collector-tail-sampling-policy";
import type { CollectorGuardFinding } from "./collector-codegen-common";
import {
  type ConsoleErrorLike,
  describeError,
  errorAnnotation,
  isRecord,
} from "./collector-codegen-common";
import {
  CollectorTailSamplingPath,
  collectorTailSamplingArtifacts,
  REGENERATE_COMMAND,
} from "./generate-collector-tail-sampling";

type EvaluateInput = {
  fragmentSource: string;
};

const REGENERATE_HINT = `Run \`${REGENERATE_COMMAND}\` and commit the regenerated collector/ artifact.`;

export function evaluateCollectorTailSampling(
  input: EvaluateInput
): CollectorGuardFinding[] {
  const findings: CollectorGuardFinding[] = [];
  validateFragmentStructure(input.fragmentSource, findings);

  if (findings.length > 0) {
    return findings;
  }

  const { fragmentYaml } = collectorTailSamplingArtifacts();
  if (input.fragmentSource !== fragmentYaml) {
    findings.push({
      file: CollectorTailSamplingPath.Fragment,
      message: `Committed tail-sampling fragment is not up to date with the policy SSOT. ${REGENERATE_HINT}`,
    });
  }

  return findings;
}

function validateFragmentStructure(
  source: string,
  findings: CollectorGuardFinding[]
): void {
  let parsed: unknown;
  try {
    parsed = YAML.parse(source);
  } catch (error) {
    findings.push({
      file: CollectorTailSamplingPath.Fragment,
      message: `Tail-sampling fragment is not valid YAML: ${describeError(error)}. ${REGENERATE_HINT}`,
    });
    return;
  }

  const tailSampling = isRecord(parsed) ? parsed.tail_sampling : undefined;
  if (!isRecord(tailSampling)) {
    findings.push({
      file: CollectorTailSamplingPath.Fragment,
      message: `Tail-sampling fragment must define a "tail_sampling" processor block. ${REGENERATE_HINT}`,
    });
    return;
  }

  const policies = tailSampling.policies;
  if (!(Array.isArray(policies) && policies.length > 0)) {
    findings.push({
      file: CollectorTailSamplingPath.Fragment,
      message: `Tail-sampling fragment "policies" must be a non-empty list. ${REGENERATE_HINT}`,
    });
    return;
  }

  const hasBaseline = policies.some(
    (policy) =>
      isRecord(policy) &&
      policy.type === "probabilistic" &&
      policy.name === CollectorTailSamplingPolicy.policyNames.baseline
  );
  if (!hasBaseline) {
    findings.push({
      file: CollectorTailSamplingPath.Fragment,
      message: `Tail-sampling fragment is missing the "${CollectorTailSamplingPolicy.policyNames.baseline}" probabilistic policy (sampling would be a no-op). ${REGENERATE_HINT}`,
    });
  }
}

export function runCollectorTailSamplingCheck(
  stderr: ConsoleErrorLike = console
): number {
  const findings = evaluateCollectorTailSampling({
    fragmentSource: readSource(CollectorTailSamplingPath.Fragment, stderr),
  });

  for (const finding of findings) {
    stderr.error(errorAnnotation(finding.file, finding.message));
  }

  return findings.length === 0 ? 0 : 1;
}

function readSource(path: string, stderr: ConsoleErrorLike): string {
  try {
    return readFileSync(path, "utf-8");
  } catch (error) {
    stderr.error(
      errorAnnotation(
        path,
        `Unable to read committed collector artifact: ${describeError(error)}. ${REGENERATE_HINT}`
      )
    );
    return "";
  }
}

if (process.argv[1]?.endsWith("check-collector-tail-sampling.ts")) {
  process.exitCode = runCollectorTailSamplingCheck();
}
