import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrDescriptionMarkdown } from "../pr-comment-markdown";
import { PrDescriptionMarkdown as PreviewDescription } from "../prototype-preview/components/pr-description-markdown";

const IMAGE_URL = "https://example.com/shot.png";
const LINK_URL = "http://example.com/pr";

describe.each([
  { surface: "branch", Description: PrDescriptionMarkdown },
  { surface: "preview", Description: PreviewDescription },
])("$surface PR description HTML images", ({ Description }) => {
  it.each([
    ["double-quoted", `<img src="${IMAGE_URL}" alt="Double">`, "Double"],
    ["single-quoted", `<img src='${IMAGE_URL}' alt='Single'>`, "Single"],
    ["unquoted-alt", `<img alt=Bare src="${IMAGE_URL}">`, "Bare"],
    ["alt-less", `<img src="${IMAGE_URL}">`, "Open image"],
  ])(
    "turns a standalone %s raw HTML image into a link",
    (_label, html, name) => {
      render(<Description text={html} />);
      expect(screen.getByRole("link", { name })).toHaveAttribute(
        "href",
        IMAGE_URL
      );
    }
  );

  it("turns a sequence of raw HTML images with any quoting into links", () => {
    render(
      <Description
        text={`<img src="${IMAGE_URL}" alt="One"> <img alt='Two' src='${LINK_URL}'> <img src="${IMAGE_URL}?x" alt=Three> <img src="${LINK_URL}">`}
      />
    );
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")])
    ).toEqual([
      ["One", IMAGE_URL],
      ["Two", LINK_URL],
      ["Three", `${IMAGE_URL}?x`],
      ["Open image", LINK_URL],
    ]);
  });

  it.each([
    [
      '<img src="data:image/png;base64,AAAA" alt=" Inline ">',
      "Image omitted: Inline",
    ],
    ['<img src="data:image/png;base64,AAAA">', "Image omitted"],
    ['<img alt="No source">', "Image omitted: No source"],
    ["<img src=local alt=Local>", "Image omitted: Local"],
  ])("replaces a non-HTTP raw HTML image %s with text", (html, copy) => {
    render(<Description text={html} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(copy)).toBeInTheDocument();
  });

  it("drops raw HTML that is not an image sequence", () => {
    render(<Description text={"<div>hidden block</div>\n\nshown"} />);
    expect(screen.queryByText("hidden block")).not.toBeInTheDocument();
    expect(screen.getByText("shown")).toBeInTheDocument();
  });
});
