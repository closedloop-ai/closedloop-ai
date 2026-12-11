"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import { useCopyToClipboard } from "@repo/design-system/hooks/use-copy-to-clipboard";

/**
 * Copies a link as an absolute URL and confirms it with the shipped "Copied
 * link" toast. A relative href resolves against the current page; an absolute
 * one (the Desktop web URL) is copied unchanged.
 */
export function useCopyLink(): (href: string) => Promise<void> {
  const [, copy] = useCopyToClipboard();
  return async (href) => {
    const url = new URL(href, globalThis.location?.href).toString();
    if (await copy(url)) {
      toast.success(COPIED_LINK_MESSAGE);
    }
  };
}

const COPIED_LINK_MESSAGE = "Copied link";
