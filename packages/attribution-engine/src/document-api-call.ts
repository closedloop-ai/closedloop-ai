import { ArtifactKind, artifactSlug } from "./evidence-terms.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import { decode, object, str } from "./transcript-fields.ts";
import { writeIdentity } from "./write-result.ts";

export const DocumentApiAction = {
  Comment: "comment",
  Delete: "delete",
  Read: "read",
  Version: "createVersion",
} as const;
export type DocumentApiAction =
  (typeof DocumentApiAction)[keyof typeof DocumentApiAction];
export type DocumentApiCall = {
  action: DocumentApiAction;
  identifier: string;
  origin: string;
  content?: string;
};

export function documentApiCall(
  command: string,
  cwd?: string
): DocumentApiCall | undefined {
  if (!(command.includes("curl") && command.includes("/documents/"))) {
    return;
  }
  const segments = shellSegments(command, cwd);
  const captured = segments.filter(({ words }) => words[0] === "curl");
  const [request] = captured;
  if (
    !request ||
    captured.length !== 1 ||
    !segments.every((segment) => permittedSegment(segment, request))
  ) {
    return;
  }
  const method = optionValues(request.words, methodOption);
  const urls = request.words.filter((word) => documentUrl.test(word));
  if (
    urls.length !== 1 ||
    method.length > 1 ||
    request.words.some((word) => unsafeOption.test(word))
  ) {
    return;
  }
  const match = documentUrl.exec(urls[0] ?? "");
  const id = match?.groups?.id;
  const slug = id && (artifactSlug(id)?.id ?? writeIdentity({ id }));
  const origin = match?.groups?.origin?.toLowerCase();
  if (!(slug && origin)) {
    return;
  }
  return scopedCall(
    method[0]?.toUpperCase() ?? "GET",
    slug,
    origin,
    match?.groups?.resource,
    request.words
  );
}

function scopedCall(
  verb: string,
  slug: string,
  origin: string,
  resource: string | undefined,
  words: readonly string[]
): DocumentApiCall | undefined {
  if (verb === "DELETE" && !resource) {
    return { action: DocumentApiAction.Delete, identifier: slug, origin };
  }
  if (verb === "GET" && !resource && !optionValues(words, dataOption).length) {
    return { action: DocumentApiAction.Read, identifier: slug, origin };
  }
  if (
    verb === "POST" &&
    resource === "/threads" &&
    artifactSlug(slug)?.kind === ArtifactKind.Issue
  ) {
    return { action: DocumentApiAction.Comment, identifier: slug, origin };
  }
  if (verb === "POST" && resource === "/versions") {
    const bodies = optionValues(words, dataOption);
    const content =
      bodies.length === 1
        ? str(object(decode(bodies[0] ?? "")).content)
        : undefined;
    if (content) {
      return {
        action: DocumentApiAction.Version,
        identifier: slug,
        origin,
        content,
      };
    }
  }
}

function permittedSegment(
  segment: ShellSegment,
  request: ShellSegment
): boolean {
  if (segment === request) {
    return !segment.before || segment.before === "&&";
  }
  const name = segment.words[0];
  return (
    (name === "cd" && !segment.before) ||
    (name === "jq" && segment.before === "|")
  );
}

function optionValues(words: readonly string[], option: RegExp): string[] {
  return words.flatMap((word, index) => {
    const match = option.exec(word);
    return match ? [match[1] ?? words[index + 1] ?? ""] : [];
  });
}

const documentUrl =
  /^(?<origin>https:\/\/[\w.-]+(?::\d+)?)\/(?:api\/)?documents\/(?<id>[\w-]+)(?<resource>\/versions|\/threads)?\/?$/i;
const methodOption = /^(?:-X|--request)(?:=(.+))?$/;
const dataOption = /^(?:-d|--data|--data-raw|--data-binary|--json)(?:=(.+))?$/;
const unsafeOption =
  /^(?:[<>&;]|-o|-O|--output(?:=|$)|--url(?:=|$)|--config(?:=|$))/;
