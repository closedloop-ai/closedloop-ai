import { createMetadata } from "@repo/seo/metadata";
import type { Metadata } from "next";
import { GitHubLogo } from "@/components/github-logo";
import { publicPathname } from "./public-pathname";

export const siteTitle = "Closedloop.ai";
export const siteDescription =
  "Team-based agentic development for production software.";

export const locales = ["en", "de", "es", "fr", "pt", "zh"] as const;

export function localize(locale: string, href: string): string {
  if (href === "/") {
    return publicPathname(`/${locale}`);
  }

  return publicPathname(`/${locale}${href}`);
}

export function getSiteLinks(locale: string) {
  return [
    { text: "Documentation", url: localize(locale, "/docs") },
    {
      type: "icon" as const,
      label: "GitHub",
      text: "GitHub",
      url: "https://github.com/closedloop-ai",
      external: true,
      icon: <GitHubLogo className="size-4" />,
    },
  ];
}

const siteOpenGraphImage = "/opengraph-image.png";

export function createPageMetadata(
  title: string,
  description: string,
  path: string | null
): Metadata {
  return createMetadata({
    title,
    description,
    image: siteOpenGraphImage,
    ...(path === null ? {} : { path }),
  });
}
