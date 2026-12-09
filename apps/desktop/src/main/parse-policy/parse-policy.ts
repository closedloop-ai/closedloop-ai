import { z } from "zod";

export type ParsePolicy = {
  readonly attributionEvidence: boolean;
};

export const PARSE_POLICY_BASE: ParsePolicy = Object.freeze({
  attributionEvidence: false,
});

export const PARSE_POLICY_ATTRIBUTION: ParsePolicy = Object.freeze({
  attributionEvidence: true,
});

export const parsePolicySchema = z.object({
  attributionEvidence: z.boolean(),
} satisfies Record<keyof ParsePolicy, z.ZodTypeAny>);

export function parsePolicyFor(attributionEvidence: boolean): ParsePolicy {
  return attributionEvidence ? PARSE_POLICY_ATTRIBUTION : PARSE_POLICY_BASE;
}

export function readParsePolicy(value: unknown): ParsePolicy {
  const parsed = parsePolicySchema.safeParse(value);
  return parsed.success
    ? parsePolicyFor(parsed.data.attributionEvidence)
    : PARSE_POLICY_BASE;
}

export function sameParsePolicy(
  left: ParsePolicy,
  right: ParsePolicy
): boolean {
  return left.attributionEvidence === right.attributionEvidence;
}

export const PARSE_POLICY_SET_STORE_OP = "parsePolicy.set" as const;
