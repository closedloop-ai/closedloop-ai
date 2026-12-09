import { DOCUMENT_ROUTE_PREFIX } from "@repo/api/src/types/document";
import type { Metadata } from "next";
import { resolveOgMetadata } from "@/lib/og-metadata";
import { DocumentEditorContainer } from "./document-editor-container";

type DocumentPageProps = {
  params: Promise<{ orgSlug: string; slug: string }>;
};

export async function generateMetadata({
  params,
}: DocumentPageProps): Promise<Metadata> {
  const { orgSlug, slug } = await params;
  return resolveOgMetadata(`${orgSlug}/${DOCUMENT_ROUTE_PREFIX}/${slug}`);
}

export default async function DocumentPage({
  params,
}: Readonly<DocumentPageProps>) {
  const { slug } = await params;
  return <DocumentEditorContainer slug={slug} />;
}
