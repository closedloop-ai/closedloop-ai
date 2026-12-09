import {
  EXTERNAL_HTTP_HREF,
  getHtmlAttribute,
  HTML_IMAGE_ALT_REGEX,
  HTML_IMAGE_SRC_REGEX,
  type MarkdownAstNode,
} from "@repo/app/branches/lib/github-comment-html";
import remarkBreaks from "remark-breaks";

const HTML_IMAGE_SEQUENCE_REGEX = /^(?:\s*<img\b[^>]*>\s*)+$/i;
const HTML_IMAGE_TAG_REGEX = /<img\b[^>]*>/gi;

export const PR_DESCRIPTION_REMARK_PLUGINS = [
  remarkBreaks,
  remarkPrDescriptionHtmlImages,
];

function remarkPrDescriptionHtmlImages() {
  return (tree: MarkdownAstNode) => replaceHtmlImages(tree);
}

function replaceHtmlImages(node: MarkdownAstNode): void {
  if (!node.children) {
    return;
  }
  node.children = node.children.flatMap((child) => {
    if (
      child.type === "html" &&
      child.value &&
      HTML_IMAGE_SEQUENCE_REGEX.test(child.value)
    ) {
      return (child.value.match(HTML_IMAGE_TAG_REGEX) ?? []).map(
        htmlImageToMarkdownNode
      );
    }
    replaceHtmlImages(child);
    return [child];
  });
}

function htmlImageToMarkdownNode(tag: string): MarkdownAstNode {
  const href = getHtmlAttribute(tag, HTML_IMAGE_SRC_REGEX);
  const alt = getHtmlAttribute(tag, HTML_IMAGE_ALT_REGEX)?.trim();
  if (!(href && EXTERNAL_HTTP_HREF.test(href))) {
    return {
      type: "text",
      value: alt ? `Image omitted: ${alt}` : "Image omitted",
    };
  }
  return {
    type: "image",
    url: href,
    alt: alt || "Open image",
  };
}
