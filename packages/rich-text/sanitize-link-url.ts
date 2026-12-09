import { AllowedLinkScheme } from "@repo/document-schema/link-uri-policy";

const SAFE_PROTOCOLS = new Set(
  Object.values(AllowedLinkScheme).map((scheme) => `${scheme}:`)
);

export function sanitizeLinkUrl(url: string): string | null {
  const trimmed = url.trim();

  if (trimmed === "") {
    return null;
  }

  if (trimmed.startsWith("#")) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  return SAFE_PROTOCOLS.has(parsed.protocol) ? trimmed : null;
}
