"use client";

import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import { useCopyLink } from "@repo/app/shared/hooks/use-copy-link";

export function useCopyWebLink(href: string | undefined): (() => void) | null {
  const webUrl = useWebUrl()(href);
  const copyLink = useCopyLink();
  if (!webUrl) {
    return null;
  }
  return () => {
    copyLink(webUrl).catch(() => undefined);
  };
}
