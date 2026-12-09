"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { ExternalLinkIcon } from "lucide-react";
import { DOCS_HELP_VIEW_ONLINE_LABEL } from "../lib/docs-help-payload";

const TRAILING_SLASH_RE = /\/+$/;

export function ViewOnlineAction({
  docsSiteUrl,
  path,
}: Readonly<{ docsSiteUrl: string; path?: string }>) {
  return (
    <Button asChild size="sm" variant="outline">
      <a
        href={
          path === undefined ? docsSiteUrl : viewOnlineHref(docsSiteUrl, path)
        }
        rel="noreferrer"
        target="_blank"
      >
        <ExternalLinkIcon aria-hidden className="size-3.5" />
        {DOCS_HELP_VIEW_ONLINE_LABEL}
      </a>
    </Button>
  );
}

function viewOnlineHref(docsSiteUrl: string, path: string): string {
  const base = docsSiteUrl.replace(TRAILING_SLASH_RE, "");
  return `${base}/${path}`;
}
