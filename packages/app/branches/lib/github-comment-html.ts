export const EXTERNAL_HTTP_HREF = /^https?:\/\//i;
export const HTML_IMAGE_SRC_REGEX =
  /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
export const HTML_IMAGE_ALT_REGEX =
  /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const HTML_ANCHOR_HREF_REGEX =
  /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

const HTML_COMMENT_OPEN = "<!--";
const HTML_COMMENT_CLOSE = "-->";
const HTML_TAG_REGEX =
  /<(\/?)([a-z][a-z0-9-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*)>/iy;
const HTML_ENTITY_REGEX =
  /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi;
const MAX_CODE_POINT = 0x10_ff_ff;

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

const AnchorTag = "a";
const BreakTag = "br";
const ImageTag = "img";
const ScriptTag = "script";
const StyleTag = "style";

const CONTENT_FREE_TAGS = new Set([ScriptTag, StyleTag]);
const UNPAIRED_OMITTED_TAGS = new Set([
  "details",
  "hr",
  "relative-time",
  "source",
  "sub",
  "summary",
  "sup",
  "wbr",
]);
const LINE_ENDING_TAGS = new Set([
  "blockquote",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "p",
  "pre",
  "summary",
  "table",
  "tr",
]);
const CELL_ENDING_TAGS = new Set(["td", "th"]);
const PHRASING_PARENT_TYPES = new Set([
  "delete",
  "emphasis",
  "heading",
  "link",
  "linkReference",
  "paragraph",
  "strong",
  "tableCell",
]);

const LINK_TYPES = new Set(["link", "linkReference"]);
const IMAGE_TYPES = new Set(["image", "imageReference"]);

const OpenTagType = "providerOpenTag";
const CloseTagType = "providerCloseTag";

export function normalizeGithubCommentHtml() {
  return (tree: MarkdownAstNode) => {
    normalizeChildren(tree, collectClosedTagNames(tree, new Set()));
  };
}

export function getHtmlAttribute(
  tag: string,
  pattern: RegExp
): string | undefined {
  const match = pattern.exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function collectClosedTagNames(
  node: MarkdownAstNode,
  closed: Set<string>
): Set<string> {
  if (node.type === "html" && node.value !== undefined) {
    for (const token of tokenizeHtml(node.value)) {
      if (token.kind === "tag" && token.closing) {
        closed.add(token.name);
      }
    }
  }
  for (const child of node.children ?? []) {
    collectClosedTagNames(child, closed);
  }
  return closed;
}

function normalizeChildren(
  parent: MarkdownAstNode,
  closedTags: ReadonlySet<string>,
  insideLink = false
): boolean {
  if (!parent.children) {
    return false;
  }
  const inLink = insideLink || LINK_TYPES.has(parent.type);
  const children = parent.children.filter(
    (child) => !normalizeChildren(child, closedTags, inLink)
  );
  let changed = children.length < parent.children.length;
  parent.children = children;
  if (PHRASING_PARENT_TYPES.has(parent.type)) {
    if (children.some((child) => child.type === "html")) {
      const phrasing = pairTags(
        children.flatMap((child) => expandChild(child, closedTags))
      );
      parent.children = inLink ? unlink(phrasing) : phrasing;
      changed = true;
    }
    return inLink && changed && parent.children.every(isBlank);
  }
  parent.children = children.flatMap((child) => {
    if (child.type !== "html") {
      const emptied = child.type === "paragraph" && !child.children?.length;
      return emptied ? [] : [child];
    }
    const phrasing = trimBlockPhrasing(
      pairTags(expandChild(child, closedTags))
    );
    return phrasing.length > 0
      ? [{ type: "paragraph", children: phrasing }]
      : [];
  });
  return false;
}

function expandChild(
  child: MarkdownAstNode,
  closedTags: ReadonlySet<string>
): PhrasingItem[] {
  if (child.type !== "html" || child.value === undefined) {
    return [child];
  }
  return tokenizeHtml(child.value).flatMap((token) =>
    token.kind === "text"
      ? [textNode(decodeHtmlEntities(token.value))]
      : expandTag(token, closedTags)
  );
}

function expandTag(
  tag: HtmlTag,
  closedTags: ReadonlySet<string>
): PhrasingItem[] {
  const { name } = tag;
  const paired = name === AnchorTag || CONTENT_FREE_TAGS.has(name);
  if (tag.closing) {
    if (paired) {
      return [{ type: CloseTagType, name }];
    }
    if (LINE_ENDING_TAGS.has(name)) {
      return [textNode("\n")];
    }
    return CELL_ENDING_TAGS.has(name) ? [textNode(" ")] : [];
  }
  if (name === BreakTag) {
    return [{ type: "break" }];
  }
  if (name === ImageTag) {
    return htmlImageNodes(tag.attributes);
  }
  if (paired) {
    const href = getHtmlAttribute(tag.attributes, HTML_ANCHOR_HREF_REGEX);
    return [
      {
        type: OpenTagType,
        name,
        raw: tag.raw,
        url: href && decodeHtmlEntities(href),
      },
    ];
  }
  return closedTags.has(name) || UNPAIRED_OMITTED_TAGS.has(name)
    ? []
    : [textNode(tag.raw)];
}

function htmlImageNodes(attributes: string): MarkdownAstNode[] {
  const src = getHtmlAttribute(attributes, HTML_IMAGE_SRC_REGEX);
  const url = src && decodeHtmlEntities(src);
  const rawAlt = getHtmlAttribute(attributes, HTML_IMAGE_ALT_REGEX);
  const alt = rawAlt ? decodeHtmlEntities(rawAlt).trim() : "";
  if (url && EXTERNAL_HTTP_HREF.test(url)) {
    return [{ type: "image", url, alt }];
  }
  return alt ? [textNode(alt)] : [];
}

function pairTags(items: PhrasingItem[]): MarkdownAstNode[] {
  const nodes: MarkdownAstNode[] = [];
  const unclosed = new Set<string>();
  for (let at = 0; at < items.length; at++) {
    const item = items[at];
    if (isOpenTag(item)) {
      const close = unclosed.has(item.name)
        ? -1
        : findCloseTag(items, item.name, at + 1);
      if (close < 0) {
        unclosed.add(item.name);
        if (item.name !== AnchorTag) {
          nodes.push(textNode(item.raw));
        }
      } else {
        if (item.name === AnchorTag) {
          nodes.push(
            ...linkNodes(item.url, pairTags(items.slice(at + 1, close)))
          );
        }
        at = close;
      }
    } else if (!isCloseTag(item)) {
      nodes.push(item);
    }
  }
  return nodes;
}

function findCloseTag(
  items: PhrasingItem[],
  name: string,
  from: number
): number {
  for (let at = from; at < items.length; at++) {
    const item = items[at];
    if (isCloseTag(item) && item.name === name) {
      return at;
    }
  }
  return -1;
}

function isOpenTag(item: PhrasingItem): item is OpenTag {
  return item.type === OpenTagType;
}

function isCloseTag(item: PhrasingItem): item is CloseTag {
  return item.type === CloseTagType;
}

function linkNodes(
  url: string | undefined,
  content: MarkdownAstNode[]
): MarkdownAstNode[] {
  const children = unlink(content);
  if (!(url && EXTERNAL_HTTP_HREF.test(url)) || children.every(isBlank)) {
    return children;
  }
  return [{ type: "link", url, children }];
}

function unlink(nodes: MarkdownAstNode[]): MarkdownAstNode[] {
  return nodes.flatMap((node) => {
    if (LINK_TYPES.has(node.type)) {
      return unlink(node.children ?? []);
    }
    if (IMAGE_TYPES.has(node.type)) {
      return node.alt ? [textNode(node.alt)] : [];
    }
    return node.children
      ? [{ ...node, children: unlink(node.children) }]
      : [node];
  });
}

function trimBlockPhrasing(nodes: MarkdownAstNode[]): MarkdownAstNode[] {
  const trimmed: MarkdownAstNode[] = [];
  for (const node of nodes) {
    if (!isBlank(node)) {
      trimmed.push(node);
    } else if (trimmed.length > 0 && !isBlank(trimmed.at(-1))) {
      trimmed.push(node.value?.includes("\n") ? textNode("\n") : node);
    }
  }
  if (isBlank(trimmed.at(-1))) {
    trimmed.pop();
  }
  const first = trimmed[0];
  if (first?.type === "text") {
    first.value = first.value?.trimStart();
  }
  const last = trimmed.at(-1);
  if (last?.type === "text") {
    last.value = last.value?.trimEnd();
  }
  return trimmed;
}

function isBlank(node: MarkdownAstNode | undefined): boolean {
  return (
    node?.type === "break" ||
    (node?.type === "text" && node.value?.trim() === "")
  );
}

function textNode(value: string): MarkdownAstNode {
  return { type: "text", value };
}

function decodeHtmlEntities(value: string): string {
  return value.replace(
    HTML_ENTITY_REGEX,
    (entity, decimal?: string, hex?: string, named?: string) => {
      if (named) {
        return NAMED_ENTITIES.get(named.toLowerCase()) ?? entity;
      }
      const codePoint = decimal
        ? Number.parseInt(decimal, 10)
        : Number.parseInt(hex ?? "", 16);
      return codePoint > 0 && codePoint <= MAX_CODE_POINT
        ? String.fromCodePoint(codePoint)
        : entity;
    }
  );
}

function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let textStart = 0;
  const pushText = (end: number) => {
    if (end > textStart) {
      tokens.push({ kind: "text", value: html.slice(textStart, end) });
    }
  };
  let at = html.indexOf("<");
  while (at >= 0) {
    let next = at + 1;
    if (html.startsWith(HTML_COMMENT_OPEN, at)) {
      const close = html.indexOf(HTML_COMMENT_CLOSE, at + 2);
      if (close < 0) {
        break;
      }
      pushText(at);
      next = close + HTML_COMMENT_CLOSE.length;
      textStart = next;
    } else {
      HTML_TAG_REGEX.lastIndex = at;
      const match = HTML_TAG_REGEX.exec(html);
      if (match) {
        pushText(at);
        next = at + match[0].length;
        textStart = next;
        tokens.push({
          kind: "tag",
          closing: match[1] === "/",
          name: match[2].toLowerCase(),
          attributes: match[3],
          raw: match[0],
        });
      }
    }
    at = html.indexOf("<", next);
  }
  pushText(html.length);
  return tokens;
}

type HtmlTag = {
  kind: "tag";
  closing: boolean;
  name: string;
  attributes: string;
  raw: string;
};

type HtmlToken = HtmlTag | { kind: "text"; value: string };

type OpenTag = {
  type: typeof OpenTagType;
  name: string;
  raw: string;
  url: string | undefined;
};

type CloseTag = { type: typeof CloseTagType; name: string };

type PhrasingItem = MarkdownAstNode | OpenTag | CloseTag;

export type MarkdownAstNode = {
  type: string;
  value?: string;
  url?: string;
  alt?: string;
  children?: MarkdownAstNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};
