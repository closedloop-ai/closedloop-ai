import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";

export function matchesFilter(
  artifact: Pick<DocumentRowData, "title" | "slug">,
  term: string
): boolean {
  const q = term.toLowerCase().trim();
  if (!q) {
    return true;
  }
  return [artifact.title, artifact.slug].some((field) =>
    field.toLowerCase().includes(q)
  );
}
