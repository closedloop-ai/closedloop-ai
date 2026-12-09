import { DOCS_MATCH_FIELD_LABEL } from "@repo/app/help/lib/docs-help-labels";
import type { SearchSurfaceResult } from "@repo/app/search/lib/search-surface-model";
import { BookOpenIcon } from "lucide-react";
import type { DocsHelpSearchHit } from "../../../shared/docs-help-contract";
import { helpPageHref } from "../../navigation/route-table";

export function docsHitsToSurfaceResults(
  hits: readonly DocsHelpSearchHit[]
): SearchSurfaceResult[] {
  return hits.map((hit) => ({
    key: `${hit.path}#${hit.headingSlug ?? ""}`,
    kindLabel: DOCS_MATCH_FIELD_LABEL[hit.matchField],
    title: hit.title,
    snippet: hit.excerpt ?? "",
    destination: helpPageHref(hit.path, hit.headingSlug),
    icon: BookOpenIcon,
  }));
}
