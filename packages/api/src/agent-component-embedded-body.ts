import { usageScopeHashForContent } from "./agent-component-usage-scope.ts";

const LEADING_FRONTMATTER_RE =
  /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;
const LEADING_WHITESPACE_RE = /^\s+/;

export function harnessEmbeddedDefinitionBody(fileContent: string): string {
  const frontmatter = LEADING_FRONTMATTER_RE.exec(fileContent);
  const rest = frontmatter
    ? fileContent.slice(frontmatter[0].length)
    : fileContent;
  return rest.replace(LEADING_WHITESPACE_RE, "");
}

export function embeddedBodyDigest(body: string, kind: string): string {
  return usageScopeHashForContent(body, kind) ?? "";
}
