// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TiptapEditorCore } from "./tiptap-editor-core";
import type {
  InlineImageResolver,
  ResolvedInlineImage,
  TiptapEditor,
} from "./types";

const BARE_ATTACHMENT_SCHEME = "attachment://";

const ATTACHMENT_ID = "00000000-0000-4000-8000-000000000001";
const ATTACHMENT_SRC = `attachment://${ATTACHMENT_ID}`;
const RESOLVED_URL = "https://example.com/diagram.png";
const DOCUMENT_MARKDOWN = `Before\n\n![Diagram](${ATTACHMENT_SRC})\n\nAfter`;

function resolvedImage(): ResolvedInlineImage {
  return {
    attachmentId: ATTACHMENT_ID,
    expiresAt: "2026-09-01T00:00:00.000Z",
    filename: "diagram.png",
    mimeType: "image/png",
    sizeBytes: 12,
    url: RESOLVED_URL,
  };
}

function documentElement(
  resolveInlineImages?: InlineImageResolver,
  onEditorReady?: (editor: TiptapEditor | null) => void
) {
  return (
    <TiptapEditorCore
      onChange={() => undefined}
      onEditorReady={onEditorReady}
      readOnly={true}
      resolveInlineImages={resolveInlineImages}
      value={DOCUMENT_MARKDOWN}
    />
  );
}

function renderDocument(resolveInlineImages?: InlineImageResolver) {
  let editor: TiptapEditor | null = null;
  const view = render(
    documentElement(resolveInlineImages, (instance) => {
      editor = instance;
    })
  );
  return { getEditor: () => editor as TiptapEditor | null, view };
}

function placeholderIn(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>(".inline-image-placeholder");
}

function renderedUrlAttributes(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[src], [href]")).flatMap(
    (element) =>
      ["src", "href"]
        .map((name) => element.getAttribute(name))
        .filter((value): value is string => value !== null)
  );
}

describe("inline image attachment refs never reach the browser", () => {
  it("renders a placeholder instead of a bare attachment ref when the resolver is unavailable, and the same document renders an image once a resolver returns one", async () => {
    const withoutResolver = renderDocument(undefined);

    await waitFor(() =>
      expect(
        withoutResolver.view.container.querySelector(
          ".inline-image-placeholder"
        )
      ).not.toBeNull()
    );
    for (const url of renderedUrlAttributes(withoutResolver.view.container)) {
      expect(url.startsWith(BARE_ATTACHMENT_SCHEME)).toBe(false);
    }
    expect(
      withoutResolver.view.container.innerHTML.includes(
        `src="${BARE_ATTACHMENT_SCHEME}`
      )
    ).toBe(false);
    expect(withoutResolver.view.container.querySelector("img")).toBeNull();

    withoutResolver.view.unmount();

    const resolve: InlineImageResolver = vi
      .fn()
      .mockResolvedValue({ images: [resolvedImage()] });
    const withResolver = renderDocument(resolve);

    const image = await screen.findByRole("img", { name: "Diagram" });
    expect(image.getAttribute("src")).toBe(RESOLVED_URL);
    expect(resolve).toHaveBeenCalledWith([ATTACHMENT_ID]);
    expect(
      withResolver.view.container.querySelector(".inline-image-placeholder")
    ).toBeNull();
  });

  it("follows the resolver on already-mounted node views, in both directions", async () => {
    const resolve: InlineImageResolver = vi
      .fn()
      .mockResolvedValue({ images: [resolvedImage()] });
    const view = render(documentElement(undefined));

    await waitFor(() =>
      expect(placeholderIn(view.container)?.textContent).toBe(
        "Image unavailable (Diagram)"
      )
    );
    expect(resolve).not.toHaveBeenCalled();

    view.rerender(documentElement(resolve));

    const image = await screen.findByRole("img", { name: "Diagram" });
    expect(image.getAttribute("src")).toBe(RESOLVED_URL);
    expect(resolve).toHaveBeenCalledWith([ATTACHMENT_ID]);
    expect(placeholderIn(view.container)).toBeNull();

    view.rerender(documentElement(undefined));

    await waitFor(() =>
      expect(placeholderIn(view.container)?.textContent).toBe(
        "Image unavailable (Diagram)"
      )
    );
    expect(view.container.querySelector("img[src]")).toBeNull();
  });

  it("keeps the ref out of the serialized `src` the DOM serializer produces, while the stored markdown round-trips unchanged", async () => {
    const { getEditor } = renderDocument(undefined);

    await waitFor(() => expect(getEditor()).not.toBeNull());
    const html = getEditor()?.getHTML() ?? "";

    expect(html.includes(`src="${BARE_ATTACHMENT_SCHEME}`)).toBe(false);
    expect(html.includes("<img")).toBe(false);

    expect(html.includes(ATTACHMENT_SRC)).toBe(true);
    expect(getEditor()?.getMarkdown()).toBe(DOCUMENT_MARKDOWN);

    getEditor()?.commands.setContent(html);
    expect(getEditor()?.getMarkdown()).toBe(DOCUMENT_MARKDOWN);
  });

  it("names the image it stands in for and marks only the in-flight state busy", async () => {
    let settle:
      | ((value: { images: ResolvedInlineImage[] }) => void)
      | undefined;
    const resolve: InlineImageResolver = vi.fn(
      () =>
        new Promise<{ images: ResolvedInlineImage[] }>((r) => {
          settle = r;
        })
    );
    const { view } = renderDocument(resolve);

    const pending = await waitFor(() => {
      const element = view.container.querySelector<HTMLElement>(
        ".inline-image-placeholder"
      );
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(pending.textContent).toBe("Loading image… (Diagram)");
    expect(pending.getAttribute("aria-busy")).toBe("true");
    expect(pending.hasAttribute("data-failed")).toBe(false);

    settle?.({ images: [] });

    await waitFor(() =>
      expect(
        view.container.querySelector<HTMLElement>(".inline-image-placeholder")
          ?.textContent
      ).toBe("Image unavailable (Diagram)")
    );
    const settled = view.container.querySelector<HTMLElement>(
      ".inline-image-placeholder"
    );
    expect(settled?.hasAttribute("aria-busy")).toBe(false);
    expect(settled?.getAttribute("data-failed")).toBe("true");
  });

  it("contains a hostile ref attribute instead of resolving or rendering it", async () => {
    const resolve: InlineImageResolver = vi
      .fn()
      .mockResolvedValue({ images: [] });
    const { getEditor, view } = renderDocument(resolve);
    await waitFor(() => expect(getEditor()).not.toBeNull());
    vi.mocked(resolve).mockClear();

    getEditor()?.commands.setContent(
      '<p>a</p><span data-inline-image="javascript:alert(1)"></span>' +
        `<img data-inline-image="https://evil.example/x" src="${ATTACHMENT_SRC}">` +
        "<p>b</p>"
    );

    await waitFor(() =>
      expect(
        view.container.querySelector(".inline-image-placeholder")
      ).not.toBeNull()
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(view.container.querySelector("img[src]")).toBeNull();
    for (const url of renderedUrlAttributes(view.container)) {
      expect(url).not.toBe("javascript:alert(1)");
      expect(url).not.toBe("https://evil.example/x");
    }
    const markdown = getEditor()?.getMarkdown() ?? "";
    expect(markdown.includes("javascript:")).toBe(false);
    expect(markdown.includes("evil.example")).toBe(false);
  });

  it("still parses the pre-ISS-8387 `<img>` serialization back into an inline image", async () => {
    const { getEditor } = renderDocument(undefined);
    await waitFor(() => expect(getEditor()).not.toBeNull());

    getEditor()?.commands.setContent(
      `<p>Before</p><img src="${ATTACHMENT_SRC}" alt="Diagram"><p>After</p>`
    );

    expect(getEditor()?.getMarkdown()).toBe(DOCUMENT_MARKDOWN);
  });

  it("renders a stored layout and keeps it through markdown and clipboard HTML", async () => {
    const sizedMarkdown = `Before\n\n![Diagram](${ATTACHMENT_SRC} "width=320 align=left")\n\nAfter`;
    const { getEditor } = renderDocument(
      vi.fn().mockResolvedValue({ images: [resolvedImage()] })
    );
    await waitFor(() => expect(getEditor()).not.toBeNull());

    getEditor()?.commands.setContent(sizedMarkdown, {
      contentType: "markdown",
    });

    const image = await screen.findByRole("img", { name: "Diagram" });
    expect(image.style.width).toBe("320px");
    expect(
      image.closest(".inline-image-wrapper")?.getAttribute("data-layout")
    ).toBe("wrap-left");
    expect(screen.queryByRole("button", { name: "Wrap left" })).toBeNull();
    expect(getEditor()?.getMarkdown()).toBe(sizedMarkdown);

    const html = getEditor()?.getHTML() ?? "";
    expect(html).toContain('data-width="320"');
    expect(html).toContain('data-layout="wrap-left"');
    getEditor()?.commands.setContent(html);
    expect(getEditor()?.getMarkdown()).toBe(sizedMarkdown);
  });
});
