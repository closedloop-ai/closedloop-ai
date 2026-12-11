import { beginAttributionOwnersRebuild } from "../../src/main/parse-policy/attribution-owners-derived.js";
import {
  effectiveParsePolicy,
  setEffectiveParsePolicy,
} from "../../src/main/parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_ATTRIBUTION,
  type ParsePolicy,
} from "../../src/main/parse-policy/parse-policy.js";

setEffectiveParsePolicy(PARSE_POLICY_ATTRIBUTION);
beginAttributionOwnersRebuild()();

export async function withParsePolicy<T>(
  policy: ParsePolicy,
  run: () => Promise<T> | T
): Promise<T> {
  const previous = effectiveParsePolicy();
  setEffectiveParsePolicy(policy);
  try {
    return await run();
  } finally {
    setEffectiveParsePolicy(previous);
  }
}
