"use client";

import type { NavigationLinkProps } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function Link(props: NavigationLinkProps) {
  const { Link: AdapterLink } = useNavigationAdapter();
  return <AdapterLink {...props} />;
}
