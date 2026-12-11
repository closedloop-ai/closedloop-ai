export function escapeXmlClosingTags(content: string): string {
  return content.replaceAll("</", "&lt;/");
}
