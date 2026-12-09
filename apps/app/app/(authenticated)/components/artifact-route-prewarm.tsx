"use client";

import { useDocumentBySlug } from "@repo/app/documents/hooks/use-documents";
import { useAuth } from "@repo/auth/client";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { resolveClientFetchedArtifactSlug } from "@/lib/artifact-route-slug";

export function ArtifactRoutePrewarm() {
  const pathname = usePath();
  const searchParams = useSearchParamsValue();
  const { isLoaded: isAuthLoaded, userId, orgSlug } = useAuth();
  const isCacheScopeResolved = isAuthLoaded && Boolean(userId);
  const isHistoricalVersion = Boolean(searchParams?.get("version"));
  const slug = isHistoricalVersion
    ? null
    : resolveClientFetchedArtifactSlug(pathname, orgSlug);

  useDocumentBySlug(slug ?? "", undefined, {
    enabled: isCacheScopeResolved && Boolean(slug),
  });
  return null;
}
