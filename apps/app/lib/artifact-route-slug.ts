import { DOCUMENT_ROUTE_PREFIX } from "@repo/api/src/types/document";

export function resolveClientFetchedArtifactSlug(
  pathname: string,
  activeOrgSlug: string | null | undefined
): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 3) {
    return null;
  }
  const [orgSlug, prefix, slug] = segments;
  if (orgSlug !== activeOrgSlug) {
    return null;
  }
  if (prefix !== DOCUMENT_ROUTE_PREFIX) {
    return null;
  }
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}
