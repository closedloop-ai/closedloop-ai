import { z } from "zod";
import { ProvenanceRelationshipKind } from "./provenance-relationship.ts";
import type {
  RelatedSessionOwner,
  RelatedSessionSummary,
  RelatedSessionsBatchResponse,
  RelatedSessionsResult,
} from "./related-session.ts";

const provenanceRelationshipKindSchema = z.enum(ProvenanceRelationshipKind);

const relatedSessionOwnerSchema = z.object({
  id: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
}) satisfies z.ZodType<RelatedSessionOwner>;

const _relatedSessionOwnerKeysCovered: Record<
  keyof RelatedSessionOwner,
  z.ZodTypeAny
> = relatedSessionOwnerSchema.shape;

export const relatedSessionSummarySchema = z.object({
  sessionArtifactId: z.string(),
  slug: z.string().nullable(),
  name: z.string().nullable(),
  status: z.string(),
  owner: relatedSessionOwnerSchema.nullable(),
  kind: provenanceRelationshipKindSchema,
  contributedAt: z.iso.datetime({ offset: true }),
}) satisfies z.ZodType<RelatedSessionSummary>;

const _relatedSessionSummaryKeysCovered: Record<
  keyof RelatedSessionSummary,
  z.ZodTypeAny
> = relatedSessionSummarySchema.shape;

export const relatedSessionsResultSchema = z
  .object({
    items: z
      .array(z.looseObject({ kind: z.unknown().optional() }))
      .transform((rows) =>
        rows.filter(
          (row) => provenanceRelationshipKindSchema.safeParse(row.kind).success
        )
      )
      .pipe(z.array(relatedSessionSummarySchema)),
    total: z.unknown().optional(),
  })
  .transform(
    ({ items, total }): RelatedSessionsResult => ({
      items,
      total: isAdmissibleTotal(total, items.length) ? total : items.length,
    })
  );

export const relatedSessionsBatchResponseSchema = z.object({
  appliedSessionArtifactIds: z.array(z.uuid()).optional(),
  appliedSessionSearch: z.string().optional(),
  results: z
    .record(z.string(), z.unknown())
    .transform((entries): Record<string, RelatedSessionsResult> => {
      const results: Record<string, RelatedSessionsResult> =
        Object.create(null);
      for (const [artifactId, entry] of Object.entries(entries)) {
        const parsed = relatedSessionsResultSchema.safeParse(entry);
        if (parsed.success) {
          results[artifactId] = parsed.data;
        }
      }
      return results;
    }),
}) satisfies z.ZodType<RelatedSessionsBatchResponse, unknown>;

export const relatedSessionsScopeResponseSchema = z
  .looseObject({
    results: z.record(
      z.string(),
      z
        .looseObject({
          items: z.array(z.unknown()),
          total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        })
        .refine((entry) => entry.total >= entry.items.length)
    ),
  })
  .transform((value) => relatedSessionsBatchResponseSchema.parse(value));

function isAdmissibleTotal(total: unknown, floor: number): total is number {
  return (
    typeof total === "number" && Number.isSafeInteger(total) && total >= floor
  );
}
