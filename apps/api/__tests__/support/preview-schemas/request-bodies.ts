import type { POST } from "@/app/preview-schemas/ensure/route";

export const PROBE_BRANCH = "iss-4489-probe";

export function bodyOfBytes(
  base: Record<string, unknown>,
  bytes: number
): Record<string, unknown> {
  const padLength = bytes - JSON.stringify({ ...base, pad: "" }).length;
  if (padLength < 0) {
    throw new Error(
      `Cannot build a ${bytes}-byte body: the envelope for ${JSON.stringify(base)} already exceeds it`
    );
  }
  return { ...base, pad: "x".repeat(padLength) };
}

export const OIDC_HEADER = "Bearer test-oidc-token";

export function ensureRequest(
  body: unknown,
  headers: Record<string, string> = { authorization: OIDC_HEADER }
) {
  const request = new Request(
    "https://api.stage.example/preview-schemas/ensure",
    { method: "POST", body: JSON.stringify(body), headers }
  );
  return request as Parameters<typeof POST>[0];
}
