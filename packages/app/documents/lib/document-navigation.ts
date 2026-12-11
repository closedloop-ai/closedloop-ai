import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import { parseTypedArtifactSlug } from "@repo/api/src/types/artifact-slug-parse";
import {
  type Document,
  DocumentType,
  getRoutePrefixForType,
} from "@repo/api/src/types/document";

const DOCUMENT_ROUTE_BUILDERS: Readonly<
  Record<DocumentType, ((slug: string) => string | null) | null>
> = {
  [DocumentType.Prd]: (slug) => getDocumentTypeRoute(DocumentType.Prd, slug),
  [DocumentType.ImplementationPlan]: (slug) =>
    getDocumentTypeRoute(DocumentType.ImplementationPlan, slug),
  [DocumentType.Feature]: (slug) =>
    getDocumentTypeRoute(DocumentType.Feature, slug),
  [DocumentType.Doc]: (slug) => getDocumentTypeRoute(DocumentType.Doc, slug),
  [DocumentType.Template]: null,
};

function routeBuilderFor(
  type: string
): ((slug: string) => string | null) | null {
  return Object.hasOwn(DOCUMENT_ROUTE_BUILDERS, type)
    ? DOCUMENT_ROUTE_BUILDERS[type as DocumentType]
    : null;
}

export const NAVIGABLE_TYPES: ReadonlySet<DocumentType> = new Set(
  (Object.keys(DOCUMENT_ROUTE_BUILDERS) as DocumentType[]).filter(
    (type) => DOCUMENT_ROUTE_BUILDERS[type] !== null
  )
);

export function isNavigableDocument(artifact: Pick<Document, "type">): boolean {
  return NAVIGABLE_TYPES.has(artifact.type);
}

export function getDocumentRoute(
  artifact: Pick<Document, "type" | "slug">
): string | null {
  const build = routeBuilderFor(artifact.type);
  return build === null ? null : build(artifact.slug);
}

export function getArtifactRoute(artifact: Artifact): string | null {
  if (artifact.type !== ArtifactType.Document) {
    return null;
  }
  return getDocumentTypeRoute(artifact.subtype, artifact.slug);
}

export function getDocumentTypeRoute(
  documentType: string | null | undefined,
  slug: string | null | undefined
): string | null {
  if (!(slug && documentType)) {
    return null;
  }
  const routePrefix = getRoutePrefixForType(documentType);
  return routePrefix ? `/${routePrefix}/${slug}` : null;
}

export function getDocumentTypeLabel(
  documentType: DocumentType | null | undefined
): string | null {
  switch (documentType) {
    case DocumentType.Feature:
      return "Issue";
    case DocumentType.Prd:
      return "PRD";
    case DocumentType.ImplementationPlan:
      return "Plan";
    case DocumentType.Template:
      return "Template";
    case DocumentType.Doc:
      return "Document";
    default:
      return null;
  }
}

export function withOrgSlug(
  orgSlug: string,
  route: string | null
): string | null {
  return route === null ? null : `/${orgSlug}${route}`;
}

export function getRouteForSlug(
  slug: string | null | undefined
): string | null {
  const parsed = parseTypedArtifactSlug(slug);
  return parsed
    ? getDocumentTypeRoute(parsed.documentType, parsed.canonicalSlug)
    : null;
}

export function getLabelForSlug(
  slug: string | null | undefined
): string | null {
  const parsed = parseTypedArtifactSlug(slug);
  return parsed ? getDocumentTypeLabel(parsed.documentType) : null;
}
