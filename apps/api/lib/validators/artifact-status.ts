import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { z } from "zod";

export const anyArtifactStatusEnum = z.enum({
  ...DocumentStatus,
  ...IssueStatus,
});

export const ANY_ARTIFACT_STATUS_COUNT = anyArtifactStatusEnum.options.length;
