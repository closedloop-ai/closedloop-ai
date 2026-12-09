"use client";

import {
  EXTERNAL_HTTP_HREF,
  type MarkdownAstNode,
  normalizeGithubCommentHtml,
} from "@repo/app/branches/lib/github-comment-html";
import { MarkdownContent } from "@repo/design-system/components/ui/primitives/markdown-content";
import { ImageIcon } from "lucide-react";
import type { ComponentPropsWithoutRef } from "react";
import remarkBreaks from "remark-breaks";
import { PR_DESCRIPTION_REMARK_PLUGINS } from "./pr-description-html-images";

const REMARK_PLUGINS = [normalizeGithubCommentHtml, remarkBreaks];
function CommentHeading({ children }: ComponentPropsWithoutRef<"h4">) {
  return <h4 className="mt-2 mb-1 font-semibold text-sm">{children}</h4>;
}

function CommentLink({ href, children }: ComponentPropsWithoutRef<"a">) {
  return (
    <a
      className="text-[var(--link)] underline underline-offset-2"
      href={href}
      rel="noreferrer noopener"
      target="_blank"
    >
      {children}
    </a>
  );
}

function CommentImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const href = typeof src === "string" ? src : undefined;
  const label = alt?.trim() ? alt : "Open image";
  if (!href) {
    return null;
  }
  return (
    <a
      className="inline-flex items-center gap-1 text-[var(--link)] underline underline-offset-2"
      href={href}
      rel="noreferrer noopener"
      target="_blank"
    >
      <ImageIcon aria-hidden className="size-3.5" />
      {label}
    </a>
  );
}

function DescriptionHeading4({ children }: ComponentPropsWithoutRef<"h4">) {
  return <h4 className="mt-3 mb-1.5 font-semibold text-sm">{children}</h4>;
}

function DescriptionHeading5({ children }: ComponentPropsWithoutRef<"h5">) {
  return <h5 className="mt-2.5 mb-1 font-medium text-[13px]">{children}</h5>;
}

function DescriptionHeading6({ children }: ComponentPropsWithoutRef<"h6">) {
  return (
    <h6 className="mt-2 mb-1 font-medium text-muted-foreground text-xs">
      {children}
    </h6>
  );
}

function DescriptionLink({
  href,
  children,
  node,
}: ComponentPropsWithoutRef<"a"> & ExtraProps) {
  if (!(href && EXTERNAL_HTTP_HREF.test(href))) {
    return <span>{children}</span>;
  }
  const linkedImageAlt = getLinkedImageAlt(node);
  if (linkedImageAlt !== null) {
    return (
      <CommentLink href={href}>
        <span className="inline-flex items-center gap-1">
          <ImageIcon aria-hidden className="size-3.5" />
          {linkedImageAlt}
        </span>
      </CommentLink>
    );
  }
  return <CommentLink href={href}>{children}</CommentLink>;
}

function DescriptionImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const href = typeof src === "string" ? src : undefined;
  if (!(href && EXTERNAL_HTTP_HREF.test(href))) {
    return <span>{alt?.trim() ? alt : "Image omitted"}</span>;
  }
  return <CommentImage alt={alt} src={href} />;
}

function DescriptionTaskCheckbox({
  checked,
  className,
  type,
}: ComponentPropsWithoutRef<"input">) {
  return (
    <input
      aria-label={checked ? "Completed task" : "Incomplete task"}
      checked={checked}
      className={className}
      readOnly
      type={type}
    />
  );
}

const PR_COMMENT_MARKDOWN_COMPONENTS = {
  a: CommentLink,
  img: CommentImage,
  h1: CommentHeading,
  h2: CommentHeading,
  h3: CommentHeading,
  h4: CommentHeading,
  h5: CommentHeading,
  h6: CommentHeading,
};

const PR_DESCRIPTION_MARKDOWN_COMPONENTS = {
  a: DescriptionLink,
  img: DescriptionImage,
  h1: DescriptionHeading4,
  h2: DescriptionHeading5,
  h3: DescriptionHeading6,
  h4: DescriptionHeading6,
  h5: DescriptionHeading6,
  h6: DescriptionHeading6,
  input: DescriptionTaskCheckbox,
};

export function PrCommentMarkdown({
  text,
  className,
}: Readonly<{ text: string; className?: string }>) {
  return (
    <MarkdownContent
      className={className}
      components={PR_COMMENT_MARKDOWN_COMPONENTS}
      remarkPlugins={REMARK_PLUGINS}
      text={text}
    />
  );
}

export function PrDescriptionMarkdown({
  text,
  className,
  highlights,
}: Readonly<{
  text: string;
  className?: string;
  highlights?: readonly string[];
}>) {
  return (
    <MarkdownContent
      className={className}
      components={PR_DESCRIPTION_MARKDOWN_COMPONENTS}
      remarkPlugins={
        highlights && highlights.length > 0
          ? [
              ...PR_DESCRIPTION_REMARK_PLUGINS,
              () => (tree: MarkdownAstNode) => markHighlights(tree, highlights),
            ]
          : PR_DESCRIPTION_REMARK_PLUGINS
      }
      skipHtml
      text={text}
    />
  );
}

const HIGHLIGHT_CLASS = "rounded-xs bg-highlight text-inherit";

function markHighlights(
  node: MarkdownAstNode,
  passages: readonly string[]
): void {
  if (!node.children) {
    return;
  }
  node.children = node.children.flatMap((child) => {
    if (child.type !== "text" || child.value === undefined) {
      markHighlights(child, passages);
      return [child];
    }
    return splitTextAtPassages(child.value, passages);
  });
}

function splitTextAtPassages(
  value: string,
  passages: readonly string[]
): MarkdownAstNode[] {
  const ranges = mergeRanges(
    passages.flatMap((passage) => occurrences(value, passage))
  );
  const nodes: MarkdownAstNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) {
      nodes.push({ type: "text", value: value.slice(at, start) });
    }
    nodes.push({
      type: "highlight",
      children: [{ type: "text", value: value.slice(start, end) }],
      data: { hName: "mark", hProperties: { className: HIGHLIGHT_CLASS } },
    });
    at = end;
  }
  if (at < value.length || nodes.length === 0) {
    nodes.push({ type: "text", value: value.slice(at) });
  }
  return nodes;
}

function occurrences(value: string, passage: string): [number, number][] {
  if (passage === "") {
    return [];
  }
  const found: [number, number][] = [];
  for (
    let at = value.indexOf(passage);
    at >= 0;
    at = value.indexOf(passage, at + 1)
  ) {
    found.push([at, at + passage.length]);
  }
  return found;
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function getLinkedImageAlt(
  node: MarkdownElementNode | undefined
): string | null {
  const image = node?.children.find(
    (child) => child.type === "element" && child.tagName === "img"
  );
  if (!(image && image.type === "element")) {
    return null;
  }
  const alt = image.properties?.alt;
  return typeof alt === "string" && alt.trim() ? alt : "Open image";
}

type ExtraProps = {
  node?: MarkdownElementNode;
};

type MarkdownElementNode = {
  children: MarkdownElementChild[];
};

type MarkdownElementChild = {
  type: string;
  tagName?: string;
  properties?: { alt?: unknown };
};
