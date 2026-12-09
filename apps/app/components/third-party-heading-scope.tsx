"use client";

import { type ReactNode, useEffect, useRef } from "react";

export function ThirdPartyHeadingScope({
  children,
  className,
  level = 2,
}: Readonly<ThirdPartyHeadingScopeProps>) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scope = scopeRef.current;
    if (scope === null) {
      return;
    }
    const requestedLevel = String(level);
    const demoteHeadings = () => {
      for (const heading of scope.querySelectorAll("h1")) {
        if (
          heading.getAttribute(DEMOTED_HEADING_ATTRIBUTE) === requestedLevel
        ) {
          continue;
        }
        heading.setAttribute("role", "heading");
        heading.setAttribute("aria-level", requestedLevel);
        heading.setAttribute(DEMOTED_HEADING_ATTRIBUTE, requestedLevel);
      }
    };

    demoteHeadings();
    const observer = new MutationObserver(demoteHeadings);
    observer.observe(scope, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [level]);

  return (
    <div className={className} ref={scopeRef}>
      {children}
    </div>
  );
}

export type ThirdPartyHeadingScopeProps = {
  children: ReactNode;
  className?: string;
  level?: 2 | 3 | 4 | 5 | 6;
};

export const DEMOTED_HEADING_ATTRIBUTE = "data-third-party-heading-demoted";
