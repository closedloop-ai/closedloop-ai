import type { ArtifactDateWindowParams } from "@repo/api/src/types/artifact-date-filter";
import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { z } from "zod";

export const artifactDateWindowShape = {
  dateField: z.enum(ArtifactDateField).optional(),
  dateFrom: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  dateTo: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
};

export function addArtifactDateWindowIssues(
  query: ArtifactDateWindowParams,
  ctx: z.RefinementCtx
): void {
  const parts = [query.dateField, query.dateFrom, query.dateTo];
  const present = parts.filter((part) => part !== undefined).length;
  if (present !== 0 && present !== parts.length) {
    ctx.addIssue({
      code: "custom",
      message:
        "dateField, dateFrom and dateTo must be supplied together or not at all",
    });
    return;
  }
  if (query.dateFrom && query.dateTo && query.dateFrom > query.dateTo) {
    ctx.addIssue({
      code: "custom",
      message: "dateFrom must not be after dateTo",
    });
  }
}
