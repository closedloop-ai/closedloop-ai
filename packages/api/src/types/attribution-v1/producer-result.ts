import { conservesAttribution } from "./conservation.ts";
import { attributionResultV1 } from "./result.ts";

export const attributionProducerResultV1 =
  attributionResultV1.refine(conservesAttribution);
