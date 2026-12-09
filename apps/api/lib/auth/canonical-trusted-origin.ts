import "server-only";

import { isTrustedOrigin } from "@/lib/trusted-origins";

export function canonicalizeTrustedOrigin(origin: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }

  if (parsed.origin !== origin) {
    return null;
  }

  return isTrustedOrigin(parsed.origin) ? parsed.origin : null;
}
