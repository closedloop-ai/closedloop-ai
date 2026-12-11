import { AttachmentPurpose } from "@repo/api/src/types/attachment";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  documentAttachments,
  documentScenarioRoutes,
} from "../stories/surfaces-v2/fixtures/document-page-fixtures";

const [first, second] = documentAttachments;
if (!(first && second)) {
  throw new Error("Expected two document attachments");
}
const UNTAGGED = { ...first, id: "untagged", purpose: undefined };
const INLINE = { ...second, id: "inline", purpose: AttachmentPurpose.Inline };

function readAttachments(routes: FixtureRoute[], purpose: string | null) {
  const path = `/documents/${first?.artifactId}/attachments`;
  const route = routes.find((candidate) => candidate.path === path);
  if (!route) {
    throw new Error(`Expected a ${path} route`);
  }
  const searchParams = new URLSearchParams(purpose === null ? "" : { purpose });
  return route.respond({
    body: undefined,
    method: "GET",
    pathname: path,
    search: `?${searchParams.toString()}`,
    searchParams,
  });
}

describe("documentScenarioRoutes attachments read", () => {
  const routes = documentScenarioRoutes({ attachments: [UNTAGGED, INLINE] });

  it("files an attachment with no purpose under Context", () => {
    expect(readAttachments(routes, AttachmentPurpose.Context)).toEqual([
      UNTAGGED,
    ]);
  });

  it("answers each purpose with only its own attachments", () => {
    expect(readAttachments(routes, AttachmentPurpose.Inline)).toEqual([INLINE]);
  });

  it("answers a read that names no purpose with nothing", () => {
    expect(readAttachments(routes, null)).toEqual([]);
  });
});
