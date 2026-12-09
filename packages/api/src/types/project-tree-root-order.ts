import { z } from "zod";
import { ProjectArtifactBoardSortDirection } from "./project-artifact-board-page.ts";

export const PROJECT_TREE_ROOT_ORDER_PARAM = "rootOrder";

/** Sort keys the Project Detail list exposes before custom field IDs. */
export const ProjectTreeRootSort = {
  Comments: "comments",
  CurrentVersion: "currentVersion",
  Owner: "owner",
  Parent: "parent",
  Priority: "priority",
  Status: "status",
  Title: "title",
  Updated: "updated",
} as const;

/** A read can acknowledge a known sort while adding newer metadata. */
export const projectTreeRootOrderResponseSchema = z.object({
  by: z.union([z.enum(ProjectTreeRootSort), z.uuid()]),
  direction: z.enum(ProjectArtifactBoardSortDirection),
});

/** A UUID sort key names a custom field owned by the current organization. */
export const projectTreeRootOrderSchema =
  projectTreeRootOrderResponseSchema.strict();

export type ProjectTreeRootOrder = z.infer<
  typeof projectTreeRootOrderResponseSchema
>;

const futureRootOrderSchema = projectTreeRootOrderResponseSchema.extend({
  by: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/),
});

/** Serialize only a sort accepted by the Project Detail read contract. */
export function encodeProjectTreeRootOrder(
  order: ProjectTreeRootOrder
): string {
  return `${order.by}:${order.direction}`;
}

/** Ignore future named sorts. Reject malformed input before it reaches storage. */
export function decodeProjectTreeRootOrder(
  value: string
): ProjectTreeRootOrder | null | undefined {
  const [by, direction, ...extra] = value.split(":");
  if (extra.length > 0) {
    return null;
  }
  const input = { by, direction };
  const parsed = projectTreeRootOrderSchema.safeParse(input);
  if (parsed.success) {
    return parsed.data;
  }
  return futureRootOrderSchema.safeParse(input).success ? undefined : null;
}
