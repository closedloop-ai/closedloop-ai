import type { DocsHelpPage } from "../../shared/docs-help-contract.js";

export type DocsBundle = {
  sourceCommit: string;
  generatedAt: string;
  docsSiteUrl: string;
  pages: readonly DocsHelpPage[];
};
