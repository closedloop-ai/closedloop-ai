import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE,
  STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE,
  storybookLinkTargetId,
  storybookStoryLinkWireSchema,
  storybookStoryReferenceShape,
} from "@repo/api/src/types/storybook-story-link.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import { ARTIFACT_LINK_SLUG_HELP, withErrorHandling } from "./tool-utils.js";

const STORYBOOK_STORY_LINKS_PATH = "/artifact-links/storybook-stories";

const STORY_REFERENCE_HELP =
  "Name either one story by its Storybook story id (`storyId`, the `id` in `iframe.html?id=`, e.g. `design-system-button--primary`) or a whole component by its Storybook component id (`componentId`, the story id's half before `--`, e.g. `design-system-button`, as keyed in the hosted Storybook's `manifests/components.json`), never both. Prefer `componentId` when linking several stories of one component: the document then shows the component once with all its stories. Also say where it is built: `branchName` for the branch's Storybook, `deploymentUrl` for one Storybook build's base URL, or both. At least one is required.";

const storyLinkWireSchema = storybookStoryLinkWireSchema.extend({
  linkCreatedAt: z.string(),
});

const createdStoryLinkWireSchema = storyLinkWireSchema.extend({
  created: z.boolean(),
});

const storyLinkListWireSchema = z.object({
  links: z.array(storyLinkWireSchema),
});

export function registerCreateStorybookStoryLink(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "create-storybook-story-link",
    {
      description: `Link a document (PRD, implementation plan or issue) to a live Storybook story so reviewers see the real component instead of a screenshot. ${STORY_REFERENCE_HELP} Idempotent: linking the same story at the same reference again returns the existing link with created=false. Remove a link with delete-artifact-link and its linkId.`,
      inputSchema: {
        documentId: z
          .string()
          .min(1)
          .describe(`The document to link from. ${ARTIFACT_LINK_SLUG_HELP}`),
        ...storybookStoryReferenceShape,
      },
    },
    ({ documentId, storyId, componentId, branchName, deploymentUrl }) =>
      withErrorHandling(async () => {
        if (storybookLinkTargetId({ storyId, componentId }) === null) {
          throw new Error(STORYBOOK_STORY_TARGET_REQUIRED_MESSAGE);
        }
        if (branchName === undefined && deploymentUrl === undefined) {
          throw new Error(STORYBOOK_STORY_REFERENCE_REQUIRED_MESSAGE);
        }
        const response = await apiClient.post<unknown>(
          STORYBOOK_STORY_LINKS_PATH,
          {
            documentId,
            ...(storyId === undefined ? {} : { storyId }),
            ...(componentId === undefined ? {} : { componentId }),
            ...(branchName === undefined ? {} : { branchName }),
            ...(deploymentUrl === undefined ? {} : { deploymentUrl }),
          }
        );
        return jsonResult(
          shapeStoryLink(createdStoryLinkWireSchema.parse(response))
        );
      })
  );
}

export function registerListStorybookStoryLinks(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-storybook-story-links",
    {
      description:
        "List the Storybook stories and components a document links to, oldest first, each with its reference, its `componentId`, and where it is shown: `embed` (rendered in place from the public Storybook) or `link_out` (opened in a new tab because the build sits behind Vercel sign-in). A null location means no Storybook URL could be derived. A linked component embedded from the public Storybook also lists its `stories`.",
      inputSchema: {
        documentId: z
          .string()
          .min(1)
          .describe(
            `The document whose links to list. ${ARTIFACT_LINK_SLUG_HELP}`
          ),
      },
    },
    ({ documentId }) =>
      withErrorHandling(async () => {
        const response = await apiClient.get<unknown>(
          STORYBOOK_STORY_LINKS_PATH,
          { documentId }
        );
        const { links } = storyLinkListWireSchema.parse(response);
        return jsonResult({ links: links.map(shapeStoryLink) });
      })
  );
}

function shapeStoryLink<T extends z.infer<typeof storyLinkWireSchema>>(
  link: T
): Omit<T, "location"> & { location: T["location"] | null } {
  return { ...link, location: link.location ?? null };
}

function jsonResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}
