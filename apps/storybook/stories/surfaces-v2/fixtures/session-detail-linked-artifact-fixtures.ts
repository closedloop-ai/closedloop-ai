import type { ArtifactLinkEndpoint } from "@repo/api/src/types/artifact";
import {
  createSessionResolvedDocumentLinks,
  sessionDocumentEndpoints,
} from "@repo/app/agents/components/detail/session-linked-documents-fixture";
import {
  SESSION_DETAIL_ID,
  sessionDetailFixture,
} from "./session-detail-fixtures";
import { liveSessionDetailsParameters } from "./session-detail-story-harness";

export function liveDocumentLinksParameters(
  documents: readonly ArtifactLinkEndpoint[] = sessionDocumentEndpoints
) {
  const parameters = liveSessionDetailsParameters(sessionDetailFixture);
  return {
    ...parameters,
    appCore: {
      ...parameters.appCore,
      apiRoutes: [
        {
          method: "GET",
          path: "/artifact-links/resolved",
          respond: () =>
            createSessionResolvedDocumentLinks(SESSION_DETAIL_ID, documents),
        },
        ...parameters.appCore.apiRoutes,
      ],
    },
  };
}
