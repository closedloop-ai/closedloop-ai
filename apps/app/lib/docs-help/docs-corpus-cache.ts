import { env } from "@/env";
import type { DocsCorpus } from "./docs-corpus";
import { readDocsCorpus, resolveDocsRoot } from "./docs-corpus";

let cached: DocsCorpus | null = null;

function docsSiteUrl(): string {
  return env.NEXT_PUBLIC_DOCS_URL ?? `${env.NEXT_PUBLIC_WEB_URL}/docs`;
}

export function docsCorpus(): DocsCorpus {
  if (cached === null) {
    cached = readDocsCorpus(resolveDocsRoot(), docsSiteUrl());
  }
  return cached;
}
