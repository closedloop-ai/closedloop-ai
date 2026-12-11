import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";

export const REQUEST_FINGERPRINT_VERSION = 1 as const;

export async function computeRequestFingerprint(
  toolName: string,
  args: unknown
): Promise<string> {
  const canonical = [
    REQUEST_FINGERPRINT_VERSION,
    toolName,
    stableStringify(args ?? {}),
  ].join("\u0000");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}
