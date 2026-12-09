"use client";

import type { ComponentType, MouseEvent } from "react";
import type {
  NavigationActions,
  NavigationLinkProps,
} from "./navigation-adapter";

export type RenderHref = (href: string) => string;

export function createHrefLink(
  actions: Pick<NavigationActions, "navigate" | "replace">,
  renderHref: RenderHref = identityHref
): ComponentType<NavigationLinkProps> {
  const HrefLink = ({
    href,
    prefetch: _prefetch,
    replace: replaceOnClick,
    scroll: _scroll,
    onClick,
    children,
    ...anchorProps
  }: NavigationLinkProps) => {
    const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (shouldDeferToBrowser(event, anchorProps.target)) {
        return;
      }
      event.preventDefault();
      if (replaceOnClick) {
        actions.replace(href);
        return;
      }
      actions.navigate(href);
    };
    return (
      <a href={renderHref(href)} onClick={handleClick} {...anchorProps}>
        {children}
      </a>
    );
  };
  return HrefLink;
}

function shouldDeferToBrowser(
  event: MouseEvent<HTMLAnchorElement>,
  target: string | undefined
): boolean {
  const hasModifier =
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  const opensElsewhere = target !== undefined && target !== "_self";
  return (
    event.defaultPrevented ||
    event.button !== 0 ||
    hasModifier ||
    opensElsewhere
  );
}

function identityHref(href: string): string {
  return href;
}
