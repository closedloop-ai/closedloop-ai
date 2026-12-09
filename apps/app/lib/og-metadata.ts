import {
  ARTIFACT_STATUS_UNKNOWN_LABEL,
  lookupStatusLabel,
} from "@repo/api/src/types/artifact-status-display";
import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentType,
  LEGACY_TYPE_ROUTE_PREFIXES,
} from "@repo/api/src/types/document";
import {
  type DocumentSlugMeta,
  documentSlugMetaSchema,
} from "@repo/api/src/types/document-slug-meta";
import { DOCUMENT_TYPE_BADGE_LABELS } from "@repo/app/documents/lib/document-type-labels";
import { ARTIFACT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { auth } from "@repo/auth/server";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { z } from "zod";
import { resolveApiOrigin } from "@/lib/api-origin";

const FALLBACK_METADATA: Metadata = {
  title: "Closedloop.ai",
  openGraph: {
    title: "Closedloop.ai",
    description: "Sign in to view this content.",
    type: "website",
    siteName: "Closedloop.ai",
  },
  twitter: {
    card: "summary",
    title: "Closedloop.ai",
    description: "Sign in to view this content.",
  },
};

function makeMetadata(
  title: string,
  description: string | undefined
): Metadata {
  const fullTitle = `${title} | Closedloop.ai`;
  return {
    title: fullTitle,
    description,
    openGraph: {
      title: fullTitle,
      description,
      type: "website",
      siteName: "Closedloop.ai",
    },
    twitter: {
      card: "summary",
      title: fullTitle,
      description,
    },
  };
}

async function fetchDocumentMeta(
  url: string
): Promise<DocumentSlugMeta | null> {
  try {
    const { getToken } = await auth();
    const token = await getToken();
    if (!token) {
      return null;
    }
    const res = await fetch(url, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return null;
    }
    const parsed = documentSlugMetaResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type OgHandler = {
  pattern: RegExp;
  resolve: (match: RegExpExecArray, apiUrl: string) => Promise<Metadata>;
};

function buildMetaUrl(
  apiUrl: string,
  slug: string,
  orgSlug: string | undefined
): string {
  const base = `${apiUrl}/documents/by-slug/${slug}/meta`;
  return orgSlug ? `${base}?org=${encodeURIComponent(orgSlug)}` : base;
}

const DOCUMENT_OG_PATH_PREFIXES = [
  DOCUMENT_ROUTE_PREFIX,
  ...Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat(),
];
const DOCUMENT_OG_PATH_PATTERN = new RegExp(
  String.raw`^(?:([^/]+)\/)?(?:${DOCUMENT_OG_PATH_PREFIXES.join("|")})\/([^/]+)$`
);

const handlers: OgHandler[] = [
  {
    pattern: DOCUMENT_OG_PATH_PATTERN,
    async resolve(match, apiUrl) {
      const orgSlug = match[1];
      const slug = match[2];
      const data = await fetchDocumentMeta(buildMetaUrl(apiUrl, slug, orgSlug));
      if (!data || data.type === DocumentType.Template) {
        return FALLBACK_METADATA;
      }
      if (data.type === DocumentType.Feature) {
        return makeMetadata(data.title, issueOgDescription(data.status));
      }
      const description =
        DOCUMENT_TYPE_BADGE_LABELS[data.type as DocumentType] ??
        data.type ??
        undefined;
      return makeMetadata(data.title, description);
    },
  },
];

function issueOgDescription(status: string | undefined): string {
  const typeLabel = DOCUMENT_TYPE_BADGE_LABELS[DocumentType.Feature];
  const description =
    lookupStatusLabel(ARTIFACT_STATUS_LABELS, status) ??
    ARTIFACT_STATUS_UNKNOWN_LABEL;
  return `${typeLabel}, ${description}`;
}

export async function resolveOgMetadata(path: string): Promise<Metadata> {
  const apiUrl = resolveApiOrigin();

  for (const handler of handlers) {
    const match = handler.pattern.exec(path);
    if (match) {
      return await handler.resolve(match, apiUrl);
    }
  }

  return FALLBACK_METADATA;
}

export async function resolveOgMetadataFromRedirectUrl(
  redirectUrl: string | string[] | undefined,
  fallback: Metadata
): Promise<Metadata> {
  if (!redirectUrl || Array.isArray(redirectUrl)) {
    return fallback;
  }

  try {
    const parsed = new URL(redirectUrl);
    const headersList = await headers();
    const host = headersList.get("host");

    if (host && parsed.host === host && parsed.pathname.length > 1) {
      return await resolveOgMetadata(parsed.pathname.slice(1));
    }
  } catch {
    const path = redirectUrl.split("?")[0];
    if (path.startsWith("/") && path.length > 1) {
      return await resolveOgMetadata(path.slice(1));
    }
  }

  return fallback;
}

type AuthPageProps = {
  searchParams: Promise<{ redirect_url?: string | string[] }>;
};

export function createAuthPageMetadataGenerator(fallback: Metadata) {
  return async function generateMetadata({
    searchParams,
  }: AuthPageProps): Promise<Metadata> {
    const { redirect_url } = await searchParams;
    return await resolveOgMetadataFromRedirectUrl(redirect_url, fallback);
  };
}

const documentSlugMetaResponseSchema = z.union([
  z
    .object({ success: z.literal(true), data: documentSlugMetaSchema })
    .transform((envelope) => envelope.data),
  documentSlugMetaSchema,
]);
