import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandList,
} from "@closedloop-ai/design-system/components/ui/command";
import { normalizedEventKey } from "@closedloop-ai/design-system/lib/keyboard-event-key";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useCallback, useEffect, useState } from "react";
import { helpPageHref } from "../../navigation/route-table";
import { useDocsHelpSurfaceEnabled } from "../../navigation/use-nav-gates";
import { DocsCommandGroup } from "./docs-command-group";
import {
  DOCS_NOT_RUN_PROMPT,
  DocsSearchSurfaceGroup,
} from "./docs-search-surface-group";

function isPaletteChord(event: KeyboardEvent): boolean {
  return normalizedEventKey(event) === "k" && (event.metaKey || event.ctrlKey);
}

export function CommandPalette() {
  const flagOn = useDocsHelpSurfaceEnabled();
  if (!flagOn) {
    return null;
  }
  return <CommandPaletteInner />;
}

function CommandPaletteInner() {
  const { navigate } = useNavigation();
  const portableSearchSurface = useFeatureFlagEnabled(
    PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!isPaletteChord(event)) {
        return;
      }
      event.preventDefault();
      setOpen((prev) => !prev);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery("");
    }
  }, []);

  const handleSelectDoc = useCallback(
    (path: string, headingSlug?: string) => {
      setOpen(false);
      setQuery("");
      navigate(helpPageHref(path, headingSlug));
    },
    [navigate]
  );

  const handleDismiss = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  return (
    <CommandDialog
      commandProps={{ shouldFilter: false }}
      description="Search the docs and jump to a page."
      onOpenChange={handleOpenChange}
      open={open}
      title="Command palette"
    >
      <CommandInput
        onValueChange={setQuery}
        placeholder="Search documentation…"
        value={query}
      />
      <CommandList>
        {portableSearchSurface ? (
          <DocsSearchSurfaceGroup onDismiss={handleDismiss} query={query} />
        ) : (
          <>
            <CommandEmpty>
              {query.trim().length === 0
                ? DOCS_NOT_RUN_PROMPT
                : `No documentation matches “${query.trim()}”.`}
            </CommandEmpty>
            <DocsCommandGroup onSelectDoc={handleSelectDoc} query={query} />
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
