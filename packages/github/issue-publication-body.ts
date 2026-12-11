import { createHash } from "node:crypto";
import { z } from "zod";
export function stripIssuePublicationFooter(
  body: string | null,
  marker: string
) {
  const value = body ?? "";
  const suffix = `\n${marker}`;
  if (!value.endsWith(suffix)) {
    return value;
  }
  const withoutMarker = value.slice(0, -suffix.length);
  const start = withoutMarker.lastIndexOf("\n\n[View in ClosedLoop](");
  if (start < 0 || !withoutMarker.endsWith(")")) {
    return value;
  }
  const link = withoutMarker.slice(start + 2);
  if (link.includes("\n")) {
    return value;
  }
  return withoutMarker.slice(0, start);
}

export function readIssueCommentPublicationIdentity(body: string) {
  const match = commentMarkerPattern.exec(body);
  if (!match) {
    return null;
  }
  const parsed = z
    .object({ organizationId: z.uuid(), commentId: z.uuid() })
    .safeParse({ organizationId: match[1], commentId: match[2] });
  return parsed.success ? parsed.data : null;
}

const commentMarkerPattern = /<!-- closedloop-comment:([^:\s]+):([^:\s]+) -->$/;

export function issuePublicationMarker(
  organizationId: string,
  artifactId: string
) {
  return `<!-- closedloop-issue:${organizationId}:${artifactId} -->`;
}

export function readIssuePublicationMarkers(body: string | null) {
  return [...(body ?? "").matchAll(issueMarkerPattern)].map((match) => ({
    organizationId: match[1],
    artifactId: match[2],
  }));
}

export function projectPublicationMarker(
  organizationId: string,
  operationKey: string
) {
  return `closedloop-${createHash("sha256").update(`${organizationId}:${operationKey}`).digest("hex")}`;
}

export function isProjectPublicationMarker(value: string) {
  return projectMarkerPattern.test(value);
}

const issueMarkerPattern = /<!-- closedloop-issue:([^: ]+):([^ >]+) -->/g;
const projectMarkerPattern = /^closedloop-[a-f0-9]{64}$/;
