import type { DocsHelpCorpusCopy } from "../lib/docs-help-labels";
import type { DocsHelpSource } from "../lib/docs-help-source";
import type { SlugifyHeading } from "./help-reader";

export type HelpSurfaceV2Props = {
  source: DocsHelpSource;
  corpusCopy: DocsHelpCorpusCopy;
  slugifyHeading: SlugifyHeading;
};
