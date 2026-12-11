"use client";

import { GitHubMark } from "@repo/design-system/components/ui/brand-icons";
import type { SVGProps } from "react";

export function GitHubLogo(props: SVGProps<SVGSVGElement>) {
  return <GitHubMark {...props} />;
}
