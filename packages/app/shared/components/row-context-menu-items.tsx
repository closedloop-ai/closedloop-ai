"use client";

import {
  useShellOpensNewTab,
  useWebUrl,
} from "@repo/app/shared/components/web-url-provider";
import { useCopyWebLink } from "@repo/app/shared/hooks/use-copy-web-link";
import {
  ContextMenuItem,
  ContextMenuSeparator,
} from "@repo/design-system/components/ui/context-menu";
import { EyeIcon, LinkIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

/** One group of a row's context menu; groups are split by a separator. */
export type RowContextMenuSection = {
  key: string;
  items: readonly ReactNode[];
};

/**
 * A row's context menu from its groups (ISS-14491), in the order the reference
 * menu groups them, or `null` when no group has an item: the row then keeps
 * the browser's own menu rather than opening an empty one.
 */
export function rowContextMenuContent(
  sections: readonly RowContextMenuSection[]
): ReactNode {
  const filled = sections
    .map((section) => ({
      key: section.key,
      items: section.items.filter(
        (item) => item !== null && item !== undefined && item !== false
      ),
    }))
    .filter((section) => section.items.length > 0);
  if (filled.length === 0) {
    return null;
  }
  return filled.map((section, index) => (
    <Fragment key={section.key}>
      {index > 0 ? <ContextMenuSeparator /> : null}
      {section.items}
    </Fragment>
  ));
}

/**
 * Open detail, Open in new tab and Copy link for one row. `href` is the row's
 * in-app href; the two link items resolve it to the web address and hide while
 * it cannot be known. A shell with no tabs hides Open in new tab on every row
 * (`WebUrlProvider`'s `newTab`, ISS-14491 D).
 */
export function rowLinkMenuItems({
  href,
  onOpenDetail,
}: {
  href?: string;
  onOpenDetail?: () => void;
}): ReactNode[] {
  return [
    onOpenDetail ? (
      <ContextMenuItem key="open-detail" onSelect={onOpenDetail}>
        <EyeIcon />
        Open detail
      </ContextMenuItem>
    ) : null,
    href ? <OpenInNewTabMenuItem href={href} key="new-tab" /> : null,
    href ? <CopyLinkMenuItem href={href} key="copy-link" /> : null,
  ];
}

function OpenInNewTabMenuItem({ href }: Readonly<{ href: string }>) {
  const webUrl = useWebUrl()(href);
  const shellOpensNewTab = useShellOpensNewTab();
  if (!(webUrl && shellOpensNewTab)) {
    return null;
  }
  return (
    <ContextMenuItem
      onSelect={() => {
        globalThis.open(webUrl, "_blank", "noopener,noreferrer");
      }}
    >
      <SquareArrowOutUpRightIcon />
      Open in new tab
    </ContextMenuItem>
  );
}

function CopyLinkMenuItem({ href }: Readonly<{ href: string }>) {
  const copy = useCopyWebLink(href);
  if (!copy) {
    return null;
  }
  return (
    <ContextMenuItem onSelect={copy}>
      <LinkIcon />
      Copy link
    </ContextMenuItem>
  );
}
