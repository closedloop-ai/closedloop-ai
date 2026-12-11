import { PARSE_POLICY_BASE, type ParsePolicy } from "./parse-policy.js";

let effective: ParsePolicy = PARSE_POLICY_BASE;

export function effectiveParsePolicy(): ParsePolicy {
  return effective;
}

export function setEffectiveParsePolicy(policy: ParsePolicy): void {
  effective = policy;
}
