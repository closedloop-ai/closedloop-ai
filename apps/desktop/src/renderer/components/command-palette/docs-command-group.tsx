import { Badge } from "@closedloop-ai/design-system/components/ui/badge";
import {
  CommandGroup,
  CommandItem,
} from "@closedloop-ai/design-system/components/ui/command";
import {
  DOCS_HELP_SEARCH_FAILED_TITLE,
  DOCS_MATCH_FIELD_LABEL,
} from "@repo/app/help/lib/docs-help-labels";
import { BookOpenIcon, TriangleAlertIcon } from "lucide-react";
import type { DocsHelpSearchHit } from "../../../shared/docs-help-contract";
import { useDocsCommandSearch } from "./use-docs-command-search";

type DocsCommandGroupProps = {
  query: string;
  onSelectDoc: (path: string, headingSlug?: string) => void;
};

function hitKey(hit: DocsHelpSearchHit): string {
  return `${hit.path}#${hit.headingSlug ?? ""}`;
}

export function DocsCommandGroup({
  query,
  onSelectDoc,
}: Readonly<DocsCommandGroupProps>) {
  const { hasFailed, hits, isSearching, retry } = useDocsCommandSearch(query);
  const hasQuery = query.trim().length > 0;

  if (!hasQuery) {
    return null;
  }

  if (hasFailed) {
    return (
      <CommandGroup heading="Docs">
        <p className="flex items-center gap-2 px-3 py-2 text-muted-foreground text-sm">
          <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
          {DOCS_HELP_SEARCH_FAILED_TITLE}
        </p>
        <CommandItem onSelect={retry} value={DOCS_SEARCH_RETRY_ITEM_VALUE}>
          {DOCS_SEARCH_RETRY_LABEL}
        </CommandItem>
      </CommandGroup>
    );
  }

  if (hits.length === 0) {
    if (isSearching) {
      return (
        <CommandGroup heading="Docs">
          <CommandItem disabled value="docs-searching">
            <BookOpenIcon aria-hidden />
            <span className="text-[var(--muted-foreground)]">Searching…</span>
          </CommandItem>
        </CommandGroup>
      );
    }
    return null;
  }

  return (
    <CommandGroup heading="Docs">
      {hits.map((hit) => (
        <CommandItem
          key={hitKey(hit)}
          onSelect={() => onSelectDoc(hit.path, hit.headingSlug)}
          value={hitKey(hit)}
        >
          <BookOpenIcon aria-hidden />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate font-medium">{hit.title}</span>
              <Badge className="shrink-0" variant="secondary">
                {DOCS_MATCH_FIELD_LABEL[hit.matchField]}
              </Badge>
            </span>
            {hit.excerpt ? (
              <span className="line-clamp-1 text-[var(--muted-foreground)] text-xs">
                {hit.excerpt}
              </span>
            ) : null}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

const DOCS_SEARCH_RETRY_ITEM_VALUE = "docs-search-retry";

export const DOCS_SEARCH_RETRY_LABEL = "Try again";
