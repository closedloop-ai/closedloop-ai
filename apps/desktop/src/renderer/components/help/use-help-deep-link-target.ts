import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useMemo } from "react";
import {
  HELP_HEADING_PARAM,
  HELP_PAGE_PARAM,
} from "../../navigation/route-table";
import type { DocsHelpInitialTarget } from "./use-docs-help";

export function useHelpDeepLinkTarget(): DocsHelpInitialTarget | null {
  const searchParams = useSearchParamsValue();
  const targetPath = searchParams.get(HELP_PAGE_PARAM);
  const targetHeading = searchParams.get(HELP_HEADING_PARAM);
  return useMemo<DocsHelpInitialTarget | null>(
    () =>
      targetPath
        ? { path: targetPath, headingSlug: targetHeading ?? undefined }
        : null,
    [targetPath, targetHeading]
  );
}
