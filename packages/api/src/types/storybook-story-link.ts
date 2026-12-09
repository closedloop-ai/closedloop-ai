import { z } from "zod";
import { ArtifactSubtype, BRANCH_NAME_MAX_LENGTH } from "./artifact.ts";
import {
  branchPreviewStorybookBaseUrl,
  HOSTED_STORYBOOK_PRODUCTION_BRANCH,
  isPublicStorybookBase,
  PRODUCTION_STORYBOOK_BASE_URL,
} from "./storybook-origins.ts";

export const STORYBOOK_STORY_LINKABLE_SUBTYPES: ReadonlySet<string> = new Set([
  ArtifactSubtype.Prd,
  ArtifactSubtype.ImplementationPlan,
  ArtifactSubtype.Feature,
]);

export const StorybookStoryStatus = {
  Linked: "LINKED",
} as const;
export type StorybookStoryStatus =
  (typeof StorybookStoryStatus)[keyof typeof StorybookStoryStatus];

export const STORYBOOK_STORY_ID_MAX_LENGTH = 255;
export const STORYBOOK_DEPLOYMENT_URL_MAX_LENGTH = 2048;

const STORYBOOK_STORY_ID_PATTERN =
  /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STORYBOOK_COMPONENT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STORY_ID_SEPARATOR = "--";
const INVALID_BRANCH_NAME_PATTERN =
  /[\s~^:?*[\\\p{Cc}]|\.\.|@\{|\/\/|^\/|\/$|\.lock$|^-|\.$/u;

export const storybookStoryIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(STORYBOOK_STORY_ID_MAX_LENGTH)
  .regex(STORYBOOK_STORY_ID_PATTERN, {
    error: "storyId must be a Storybook story id such as `button--primary`",
  });

export const storybookComponentIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(STORYBOOK_STORY_ID_MAX_LENGTH)
  .regex(STORYBOOK_COMPONENT_ID_PATTERN, {
    error:
      "componentId must be a Storybook component id such as `design-system-button`",
  });

export const storybookBranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(BRANCH_NAME_MAX_LENGTH)
  .refine((value) => !INVALID_BRANCH_NAME_PATTERN.test(value), {
    error: "branchName must be a valid git branch name",
  });

export const storybookDeploymentUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(STORYBOOK_DEPLOYMENT_URL_MAX_LENGTH)
  .pipe(
    z.url({ protocol: /^https$/, error: "deploymentUrl must be an https URL" })
  )
  .superRefine((value, ctx) => {
    if (!URL.canParse(value)) {
      return;
    }
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) {
      ctx.addIssue({
        code: "custom",
        message:
          "deploymentUrl must not carry credentials, a query or a fragment",
      });
    }
  })
  .transform((value) => {
    if (!URL.canParse(value)) {
      return value;
    }
    const url = new URL(value);
    return `${url.origin}${url.pathname}`.replace(TRAILING_SLASHES, "");
  });

const TRAILING_SLASHES = /\/+$/;

export const storybookStoryReferenceShape = {
  storyId: storybookStoryIdSchema.optional(),
  componentId: storybookComponentIdSchema.optional(),
  branchName: storybookBranchNameSchema.optional(),
  deploymentUrl: storybookDeploymentUrlSchema.optional(),
};

export const STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE =
  "Provide branchName, deploymentUrl, or both";

export const STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE =
  "Provide exactly one of storyId or componentId";

export function storybookLinkTargetId(body: {
  storyId?: string;
  componentId?: string;
}): string | null {
  if (body.storyId !== undefined && body.componentId === undefined) {
    return body.storyId;
  }
  if (body.componentId !== undefined && body.storyId === undefined) {
    return body.componentId;
  }
  return null;
}

export function storybookComponentIdOf(storybookId: string): string {
  const separator = storybookId.indexOf(STORY_ID_SEPARATOR);
  return separator === -1 ? storybookId : storybookId.slice(0, separator);
}

export function isStorybookComponentId(storybookId: string): boolean {
  return !storybookId.includes(STORY_ID_SEPARATOR);
}

export type StorybookStoryReference = {
  storyId: string;
  branchName: string | null;
  deploymentUrl: string | null;
};

export const StorybookStoryLocationKind = {
  Embed: "embed",
  LinkOut: "link_out",
} as const;
export type StorybookStoryLocationKind =
  (typeof StorybookStoryLocationKind)[keyof typeof StorybookStoryLocationKind];

export type StorybookStoryLocation = {
  kind: StorybookStoryLocationKind;
  url: string;
};

export type StorybookComponentStory = {
  storyId: string;
  name: string;
  location: StorybookStoryLocation;
};

export type StorybookStoryLink = {
  linkId: string;
  linkCreatedAt: Date;
  documentId: string;
  storyArtifactId: string;
  story: StorybookStoryReference;
  componentId: string;
  stories?: StorybookComponentStory[];
  location: StorybookStoryLocation | null;
};

export type StorybookStoryLinkList = {
  links: StorybookStoryLink[];
};

export const storybookStoryLinkWireSchema = z.object({
  linkId: z.string().min(1),
  documentId: z.string().min(1),
  storyArtifactId: z.string().min(1),
  story: z.object({
    storyId: z.string().min(1),
    branchName: z.string().nullable().optional(),
    deploymentUrl: z.string().nullable().optional(),
  }),
  location: z
    .object({ kind: z.string(), url: z.string() })
    .nullable()
    .optional(),
  componentId: z.string().min(1).optional(),
  stories: z.array(z.unknown()).optional(),
});

export const storybookComponentStoryWireSchema = z.object({
  storyId: z.string().min(1),
  name: z.string().nullable().optional(),
  location: z
    .object({ kind: z.string(), url: z.string() })
    .nullable()
    .optional(),
});

export const storybookStoryLinkListWireSchema = z.object({
  links: z.array(storybookStoryLinkWireSchema),
});

export type CreateStorybookStoryLinkResult = StorybookStoryLink & {
  created: boolean;
};

export function storybookStoryLocatorKey(
  reference: Pick<StorybookStoryReference, "branchName" | "deploymentUrl">
): string {
  return JSON.stringify([reference.branchName, reference.deploymentUrl]);
}

export function resolveStorybookStoryLocation(
  story: StorybookStoryReference,
  options: { branchMerged: boolean }
): StorybookStoryLocation | null {
  const embedBase = resolveStorybookEmbedBase(story, options);
  if (embedBase !== null) {
    return storybookEmbedLocation(embedBase, story.storyId);
  }
  const linkOutBase =
    (story.branchName === null
      ? null
      : branchPreviewStorybookBaseUrl(story.branchName)) ?? story.deploymentUrl;
  return linkOutBase === null
    ? null
    : {
        kind: StorybookStoryLocationKind.LinkOut,
        url: `${linkOutBase}/?path=${encodeURIComponent(`/story/${story.storyId}`)}`,
      };
}

export function resolveStorybookEmbedBase(
  story: Pick<StorybookStoryReference, "branchName" | "deploymentUrl">,
  options: { branchMerged: boolean }
): string | null {
  if (
    story.branchName !== null &&
    (options.branchMerged ||
      story.branchName === HOSTED_STORYBOOK_PRODUCTION_BRANCH)
  ) {
    return PRODUCTION_STORYBOOK_BASE_URL;
  }
  if (
    story.deploymentUrl !== null &&
    isPublicStorybookBase(story.deploymentUrl)
  ) {
    return story.deploymentUrl;
  }
  return null;
}

export function storybookEmbedLocation(
  baseUrl: string,
  storyId: string
): StorybookStoryLocation {
  const id = isStorybookComponentId(storyId)
    ? `${storyId}${STORY_ID_SEPARATOR}`
    : storyId;
  const query = new URLSearchParams({ id, viewMode: "story" });
  return {
    kind: StorybookStoryLocationKind.Embed,
    url: `${baseUrl}/iframe.html?${query.toString()}`,
  };
}
