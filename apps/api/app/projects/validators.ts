import { Priority } from "@repo/api/src/types/common";
import { unguardedGuardMessage } from "@repo/api/src/types/optimistic-write-guard";
import {
  MAX_PROJECT_TEAMS,
  PROJECT_TEAM_CAP_MESSAGE,
  ProjectStatus,
  repositoryOverridesValidator,
} from "@repo/api/src/types/project";
import { z } from "zod";
import {
  sanitizedTextFields,
  sanitizeJsonTree,
  sanitizeTextFields,
  sanitizeTextValue,
} from "@/lib/sanitize-text-fields";
import { transformIsoDateTime } from "@/lib/validators/date-time";
import { jsonValueValidator } from "@/lib/validators/json";

const priorityEnum = z.enum(Priority);
const projectStatusEnum = z.enum(ProjectStatus);

export const TEAM_REQUIRED_MESSAGE = "At least one team is required";

const projectSettingsBodyValidator = z
  .object({
    repositoryOverrides: repositoryOverridesValidator.optional(),
  })
  .catchall(jsonValueValidator);

const createProjectBodyValidator = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().optional(),
  priority: priorityEnum.optional(),
  status: projectStatusEnum.optional(),
  assigneeId: z.uuid().nullable().optional(),
  slug: z.string().nullable().optional(),
  targetDate: z.iso
    .datetime()
    .nullable()
    .optional()
    .transform(transformIsoDateTime),
  teamIds: z
    .array(z.uuid())
    .min(1, TEAM_REQUIRED_MESSAGE)
    .max(MAX_PROJECT_TEAMS, PROJECT_TEAM_CAP_MESSAGE),
});

const updateProjectBodyValidator = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  expectedName: z.string().optional(),
  expectedDescription: z.string().optional(),
  expectedStatus: projectStatusEnum.optional(),
  expectedPriority: priorityEnum.nullable().optional(),
  expectedAssigneeId: z.uuid().nullable().optional(),
  priority: priorityEnum.nullable().optional(),
  status: projectStatusEnum.optional(),
  assigneeId: z.uuid().nullable().optional(),
  targetDate: z.iso
    .datetime()
    .nullable()
    .optional()
    .transform(transformIsoDateTime),
  teamIds: z
    .array(z.uuid())
    .min(1, TEAM_REQUIRED_MESSAGE)
    .max(MAX_PROJECT_TEAMS, PROJECT_TEAM_CAP_MESSAGE)
    .optional(),
  settings: sanitizeJsonTree(projectSettingsBodyValidator).optional(),
  codebaseSummary: z.string().nullable().optional(),
  lastIndexedAt: z.iso
    .datetime()
    .nullable()
    .optional()
    .transform(transformIsoDateTime),
  customFields: z
    .record(
      z.uuid(),
      sanitizeTextValue(
        z.union([
          z.string().max(10_000),
          z.number(),
          z.array(z.uuid()).max(100),
          z.null(),
        ])
      )
    )
    .optional(),
});

const refinedUpdateProjectValidator = updateProjectBodyValidator
  .refine(
    (body) => body.expectedName === undefined || body.name !== undefined,
    { message: unguardedGuardMessage("name"), path: ["expectedName"] }
  )
  .refine(
    (body) =>
      body.expectedDescription === undefined || body.description !== undefined,
    {
      message: unguardedGuardMessage("description"),
      path: ["expectedDescription"],
    }
  )
  .refine(
    (body) => body.expectedStatus === undefined || body.status !== undefined,
    { message: unguardedGuardMessage("status"), path: ["expectedStatus"] }
  )
  .refine(
    (body) =>
      body.expectedPriority === undefined || body.priority !== undefined,
    { message: unguardedGuardMessage("priority"), path: ["expectedPriority"] }
  )
  .refine(
    (body) =>
      body.expectedAssigneeId === undefined || body.assigneeId !== undefined,
    {
      message: unguardedGuardMessage("assigneeId"),
      path: ["expectedAssigneeId"],
    }
  );

export const createProjectValidator = sanitizeTextFields(
  createProjectBodyValidator,
  sanitizedTextFields({
    name: true,
    description: true,
    priority: false,
    status: false,
    assigneeId: false,
    slug: true,
    targetDate: false,
    teamIds: false,
  } satisfies Record<keyof typeof createProjectBodyValidator.shape, boolean>)
);

export const updateProjectValidator = sanitizeTextFields(
  refinedUpdateProjectValidator,
  sanitizedTextFields({
    name: true,
    description: true,
    expectedName: false,
    expectedDescription: false,
    expectedStatus: false,
    expectedPriority: false,
    expectedAssigneeId: false,
    priority: false,
    status: false,
    assigneeId: false,
    targetDate: false,
    teamIds: false,
    settings: false,
    codebaseSummary: true,
    lastIndexedAt: false,
    customFields: false,
  } satisfies Record<keyof typeof updateProjectBodyValidator.shape, boolean>)
);
