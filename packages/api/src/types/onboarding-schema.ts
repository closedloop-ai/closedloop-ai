import { z } from "zod";
import {
  ChecklistItemId,
  type OnboardingChecklistItem,
  type OnboardingStatus,
} from "./onboarding.ts";

const checklistItemIdSchema = z.enum(ChecklistItemId);

const onboardingChecklistItemSchema = z.object({
  id: checklistItemIdSchema,
  label: z.string(),
  description: z.string(),
  completed: z.boolean(),
  href: z.string().optional(),
  external: z.boolean().optional(),
}) satisfies z.ZodType<OnboardingChecklistItem>;

const _checklistItemKeysCovered: Record<
  keyof OnboardingChecklistItem,
  z.ZodTypeAny
> = onboardingChecklistItemSchema.shape;

export const onboardingStatusSchema = z.object({
  wizardCompleted: z.boolean(),
  checklistDismissed: z.boolean(),
  checklist: z
    .array(z.looseObject({ id: z.unknown().optional() }))
    .transform((items) =>
      items.filter((item) => checklistItemIdSchema.safeParse(item.id).success)
    )
    .pipe(z.array(onboardingChecklistItemSchema)),
}) satisfies z.ZodType<OnboardingStatus>;

const _onboardingStatusKeysCovered: Record<
  keyof OnboardingStatus,
  z.ZodTypeAny
> = onboardingStatusSchema.shape;
