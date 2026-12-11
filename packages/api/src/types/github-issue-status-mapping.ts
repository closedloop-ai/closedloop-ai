import { z } from "zod";
import { IssueStatus } from "./document.ts";

export const gitHubIssueStatusMappingSchema = z
  .object({
    repositoryId: z.uuid(),
    projectId: z.uuid(),
    fieldId: z.string().min(1),
    optionStatuses: z.record(z.string().min(1), z.enum(IssueStatus)),
    outboundOptions: z.partialRecord(z.enum(IssueStatus), z.string().min(1)),
  })
  .strict()
  .superRefine((rule, context) => {
    const statuses = new Set(Object.values(rule.optionStatuses));
    if (!statuses.size) {
      context.addIssue({
        code: "custom",
        path: ["optionStatuses"],
        message: "Map at least one source option",
      });
    }
    for (const status of statuses) {
      const option = rule.outboundOptions[status];
      if (!(option && rule.optionStatuses[option] === status)) {
        context.addIssue({
          code: "custom",
          path: ["outboundOptions", status],
          message: "Choose an outbound option for each mapped status",
        });
      }
    }
    for (const [status, option] of Object.entries(rule.outboundOptions)) {
      if (!option || rule.optionStatuses[option] !== status) {
        context.addIssue({
          code: "custom",
          path: ["outboundOptions", status],
          message: "Outbound option must map to the same status",
        });
      }
    }
  });
export type GitHubIssueStatusMapping = z.infer<
  typeof gitHubIssueStatusMappingSchema
>;
export const gitHubIssueStatusMappingsSchema = z
  .array(gitHubIssueStatusMappingSchema)
  .superRefine((rules, context) => {
    const repositories = new Set<string>();
    for (const [index, rule] of rules.entries()) {
      if (repositories.has(rule.repositoryId)) {
        context.addIssue({
          code: "custom",
          path: [index, "repositoryId"],
          message: "Choose one authoritative field per repository",
        });
      }
      repositories.add(rule.repositoryId);
    }
  });
export function mappedProjectStatus(
  rule: GitHubIssueStatusMapping,
  optionId: string
): IssueStatus | undefined {
  return Object.hasOwn(rule.optionStatuses, optionId)
    ? rule.optionStatuses[optionId]
    : undefined;
}
