const ATX_H1 = /^#[^\S\n]+(.+?)(?:[^\S\n]+#+)?$/;

const SETEXT_H1_UNDERLINE = /^=+$/;

const WHITESPACE_RUN = /\s+/g;

export function bodyLeadsWithTitleHeading(
  content: string | null | undefined,
  title: string | null | undefined
): boolean {
  const heading = readLeadingHeading(content);
  if (heading === null) {
    return false;
  }
  const normalizedTitle = normalizeHeadingText(title ?? "");
  return normalizedTitle.length > 0 && heading === normalizedTitle;
}

function readLeadingHeading(content: string | null | undefined): string | null {
  if (!content) {
    return null;
  }
  const lines = content.split("\n");
  const firstIndex = lines.findIndex((line) => line.trim().length > 0);
  if (firstIndex === -1) {
    return null;
  }
  const first = lines[firstIndex].trim();
  const atx = ATX_H1.exec(first);
  if (atx) {
    return normalizeHeadingText(atx[1]);
  }
  const next = lines[firstIndex + 1]?.trim() ?? "";
  if (SETEXT_H1_UNDERLINE.test(next)) {
    return normalizeHeadingText(first);
  }
  return null;
}

function normalizeHeadingText(value: string): string {
  return value.trim().replace(WHITESPACE_RUN, " ").toLowerCase();
}
