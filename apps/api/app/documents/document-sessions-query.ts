import { z } from "zod";
import { branchTraceCursorQuerySchema } from "@/app/branches/branch-list-query";

export const documentSessionsPageQuerySchema =
  branchTraceCursorQuerySchema.omit({ cursor: true });

export type DocumentSessionsPageQuery = z.infer<
  typeof documentSessionsPageQuerySchema
>;

const wholeTraceQuerySchema = z.unknown().transform(() => undefined);

export function documentSessionsQuerySchemaFor(searchParams: URLSearchParams) {
  return searchParams.has("pageMode")
    ? documentSessionsPageQuerySchema
    : wholeTraceQuerySchema;
}
