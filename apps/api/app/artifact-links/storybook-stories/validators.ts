import {
  STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE,
  STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE,
  storybookLinkTargetId,
  storybookStoryReferenceShape,
} from "@repo/api/src/types/storybook-story-link";
import { z } from "zod";
import { uuidOrSlug } from "@/lib/identifier-utils";

export const createStorybookStoryLinkValidator = z
  .object({
    documentId: uuidOrSlug(),
    ...storybookStoryReferenceShape,
  })
  .refine((body) => storybookLinkTargetId(body) !== null, {
    message: STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE,
    path: ["storyId"],
  })
  .refine(
    (body) => body.branchName !== undefined || body.deploymentUrl !== undefined,
    {
      message: STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE,
      path: ["branchName"],
    }
  )
  .transform(({ storyId, componentId, ...rest }) => ({
    ...rest,
    targetId: storybookLinkTargetId({ storyId, componentId }) ?? "",
  }));

export const listStorybookStoryLinksQueryValidator = z.object({
  documentId: uuidOrSlug(),
});
