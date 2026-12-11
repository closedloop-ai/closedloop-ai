import { DocumentType } from "./document.ts";
import { SlugPrefix } from "./slug-prefix.ts";

export const ARTIFACT_SLUG_PREFIXES: Partial<Record<DocumentType, SlugPrefix>> =
  {
    [DocumentType.Prd]: SlugPrefix.Prd,
    [DocumentType.ImplementationPlan]: SlugPrefix.Plan,
    [DocumentType.Feature]: SlugPrefix.Issue,
    [DocumentType.Doc]: SlugPrefix.Doc,
  };
