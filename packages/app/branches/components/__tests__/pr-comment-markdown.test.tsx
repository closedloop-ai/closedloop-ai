import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PrCommentMarkdown,
  PrDescriptionMarkdown,
} from "../pr-comment-markdown";
import {
  CODEX_REVIEW_SUMMARY_BODY,
  VERCEL_DEPLOYMENTS_BODY,
} from "./pr-comment-provider-fixtures";

const IMAGE_URL = "https://example.com/shot.png";
const LINK_URL = "https://example.com/pr";
const FAILED_CELL_NAME = /Failed/;

describe("PrCommentMarkdown images", () => {
  it("labels an alt-less image link as Open image", () => {
    render(<PrCommentMarkdown text={`![](${IMAGE_URL})`} />);
    const link = screen.getByRole("link", { name: "Open image" });
    expect(link).toHaveAttribute("href", IMAGE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders nothing for an image with an empty source", () => {
    render(<PrCommentMarkdown text="before ![alt text]() after" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("alt text")).not.toBeInTheDocument();
  });
});

describe("PrCommentMarkdown provider markup", () => {
  it("suppresses Codex's hidden metadata and tag soup, keeping the review", () => {
    const { container } = render(
      <PrCommentMarkdown text={CODEX_REVIEW_SUMMARY_BODY} />
    );

    expect(container).not.toHaveTextContent("codex-review-state");
    expect(container).not.toHaveTextContent("commit_sha");
    expect(container).not.toHaveTextContent("<");

    expect(screen.getByText("Codex Review Summary")).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: FAILED_CELL_NAME })
    ).toHaveTextContent("2026-10-16T19:01:51.032680Z");
    expect(screen.getByText("ℹ️ About Codex in GitHub")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Your team has set up Codex to review pull requests in this repo",
      })
    ).toHaveAttribute(
      "href",
      "https://chatgpt.com/codex/cloud/settings/general"
    );
  });

  it("keeps Vercel's readable content and real links, with no tag text", () => {
    const { container } = render(
      <PrCommentMarkdown text={VERCEL_DEPLOYMENTS_BODY} />
    );

    expect(container).not.toHaveTextContent("<");
    expect(container).not.toHaveTextContent("srcset");
    expect(screen.getByText("3 Skipped Deployments")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "web-stage" })).toHaveAttribute(
      "href",
      "https://vercel.com/closed-loop/web-stage"
    );
    expect(
      screen.getByRole("link", { name: "Request Review" })
    ).toHaveAttribute(
      "href",
      "https://vercel.com/vercel-agent/request-review?owner=closedloop-ai&repo=closedloop-ai&pr=4972"
    );
    expect(container.querySelectorAll("a a")).toHaveLength(0);
    expect(container.querySelector("img")).toBeNull();
  });

  it("omits a hidden comment that shares a line or a block with prose", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={"<!-- first --> kept after\n\ninline <!-- second --> kept"}
      />
    );
    expect(container).toHaveTextContent("kept after");
    expect(container).toHaveTextContent("inline kept");
    expect(container).not.toHaveTextContent("first");
    expect(container).not.toHaveTextContent("second");
  });

  it("does not hide what follows an unterminated comment", () => {
    const { container } = render(
      <PrCommentMarkdown text={"<!-- never closed\n\nStill visible"} />
    );
    expect(container).toHaveTextContent("<!-- never closed");
    expect(container).toHaveTextContent("Still visible");
    expect(container.querySelector("script,img")).toBeNull();
  });

  it("keeps markup in code examples literal", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={[
          "Use `<!-- kept-inline -->` and `<details>` here.",
          "",
          "```html",
          "<!-- kept-fenced -->",
          '<relative-time datetime="x">now</relative-time>',
          "```",
          "",
          "<details><summary>Escaped &lt;b&gt; &amp; friends</summary></details>",
        ].join("\n")}
      />
    );
    expect(container).toHaveTextContent("<!-- kept-inline -->");
    expect(container).toHaveTextContent("<details>");
    expect(container).toHaveTextContent("<!-- kept-fenced -->");
    expect(container).toHaveTextContent(
      '<relative-time datetime="x">now</relative-time>'
    );
    expect(screen.getByText("Escaped <b> & friends")).toBeInTheDocument();
  });

  it("leaves an unpaired generic-looking token in prose readable", () => {
    render(<PrCommentMarkdown text="Prefer Array<string> over any." />);
    expect(
      screen.getByText("Prefer Array<string> over any.")
    ).toBeInTheDocument();
  });

  it("omits an unsupported paired wrapper and keeps its text", () => {
    render(
      <PrCommentMarkdown text="Press <kbd>Enter</kbd> <x-bot>now</x-bot>" />
    );
    expect(screen.getByText("Press Enter now")).toBeInTheDocument();
  });

  it("still removes sub and sup wrappers", () => {
    render(<PrCommentMarkdown text="<sub>small</sub> and <sup>high" />);
    expect(screen.getByText("small and high")).toBeInTheDocument();
  });

  it("renders a line break tag as a break", () => {
    const { container } = render(<PrCommentMarkdown text="one<br/>two" />);
    expect(container.querySelector("p br")).not.toBeNull();
    expect(container).toHaveTextContent("one two");
  });

  it.each([
    ["script in a wrapper", "<details><script>alert(1)</script>safe</details>"],
    ["inline script", "before <script>alert(1)</script> safe"],
    ["uppercase script", "<SCRIPT SRC=x>alert(1)</SCRIPT>safe"],
    [
      "style in a wrapper",
      "<details><style>x{color:alert(1)}</style>safe</details>",
    ],
    ["onerror image", "<details><img src=x onerror=alert(1)>safe</details>"],
    ["javascript link", '<a href="javascript:alert(1)">safe</a>'],
    ["encoded javascript link", '<a href="java&#115;cript:alert(1)">safe</a>'],
    ["event handler link", '<a onclick="alert(1)">safe</a>'],
  ])("keeps only inert text for hostile input: %s", (_label, text) => {
    const { container } = render(<PrCommentMarkdown text={text} />);
    expect(container).toHaveTextContent("safe");
    expect(container).not.toHaveTextContent("alert(1)");
    expect(
      container.querySelector("script,style,img,details,[onerror],[onclick]")
    ).toBeNull();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("leaves an unterminated script as inert text", () => {
    const { container } = render(
      <PrCommentMarkdown text={"<script>alert(1)\n\nStill visible"} />
    );
    expect(container).toHaveTextContent("Still visible");
    expect(container).toHaveTextContent("<script>alert(1)");
    expect(container.querySelector("script")).toBeNull();
  });

  it("strips event handlers from a supported image and keeps its target", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`<img src="${IMAGE_URL}" alt="Shot" onerror="alert(1)">`}
      />
    );
    expect(screen.getByRole("link", { name: "Shot" })).toHaveAttribute(
      "href",
      IMAGE_URL
    );
    expect(screen.getByRole("link", { name: "Shot" })).not.toHaveAttribute(
      "onerror"
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it("decodes an escaped ampersand in a raw link's target", () => {
    render(
      <PrCommentMarkdown
        text={'<a href="https://example.com/?a=1&amp;b=2">go</a>'}
      />
    );
    expect(screen.getByRole("link", { name: "go" })).toHaveAttribute(
      "href",
      "https://example.com/?a=1&b=2"
    );
  });

  it("keeps a relative raw link's text and drops the link", () => {
    render(<PrCommentMarkdown text='<a href="/settings">kept</a>' />);
    expect(screen.getByText("kept")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps summary text apart from what follows it", () => {
    const { container } = render(
      <PrCommentMarkdown text="<details><summary>Title</summary>Body</details>" />
    );
    expect(container).toHaveTextContent("Title Body");
    expect(container.querySelector("p br")).not.toBeNull();
  });

  it("keeps HTML table cells apart", () => {
    const { container } = render(
      <PrCommentMarkdown text="<table><tr><td>one</td><td>two</td></tr></table>" />
    );
    expect(container).toHaveTextContent("one two");
  });

  it("drops the blank lines of a tag-only layout", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={"<details>\n<summary>Title</summary>\n<br/>\n</details>"}
      />
    );
    expect(screen.getByText("Title")).toBeInTheDocument();
    expect(container.querySelector("br")).toBeNull();
  });

  it("leaves no empty paragraph for a line with nothing readable", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`<a href="${LINK_URL}"><img src="${IMAGE_URL}" alt=""></a>\n\nkept`}
      />
    );
    expect(
      [...container.querySelectorAll("p")].map((p) => p.textContent)
    ).toEqual(["kept"]);
  });

  it.each([
    [
      "under emphasis",
      `[**<img src="${IMAGE_URL}" alt="Badge">**](${LINK_URL})`,
    ],
    [
      "in a reference link",
      `[<img src="${IMAGE_URL}" alt="Badge">][ref]\n\n[ref]: ${LINK_URL}`,
    ],
  ])("does not nest links for a raw image %s", (_label, text) => {
    const { container } = render(<PrCommentMarkdown text={text} />);
    expect(screen.getByRole("link", { name: "Badge" })).toHaveAttribute(
      "href",
      LINK_URL
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it.each([
    ["directly", `[<img src="${IMAGE_URL}">](${LINK_URL}) kept`],
    ["under emphasis", `[**<img src="${IMAGE_URL}">**](${LINK_URL}) kept`],
    [
      "with only spacing left",
      `[ <img src="${IMAGE_URL}"> ](${LINK_URL}) kept`,
    ],
    [
      "with only a break left",
      `[<img src="${IMAGE_URL}"><br>](${LINK_URL}) kept`,
    ],
  ])(
    "drops a Markdown link an alt-less raw image leaves empty %s",
    (_label, text) => {
      const { container } = render(<PrCommentMarkdown text={text} />);
      expect(container).toHaveTextContent("kept");
      expect(container.querySelector("a")).toBeNull();
    }
  );

  it("drops a raw anchor left with only spacing", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`x <a href="${LINK_URL}"> <img src="${IMAGE_URL}"> </a> y`}
      />
    );
    expect(container).toHaveTextContent("x y");
    expect(container.querySelector("a")).toBeNull();
  });

  it("keeps a blank Markdown link that carries no raw HTML", () => {
    const { container } = render(
      <PrCommentMarkdown text={`[ ](${LINK_URL}) kept`} />
    );
    expect(container.querySelector("a")).toHaveAttribute("href", LINK_URL);
    expect(container).toHaveTextContent("kept");
  });

  it("does not nest a reference link inside a raw anchor", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`<a href="${LINK_URL}">see [inner][ref]</a>\n\n[ref]: ${IMAGE_URL}`}
      />
    );
    expect(screen.getByRole("link", { name: "see inner" })).toHaveAttribute(
      "href",
      LINK_URL
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it("does not nest a reference-style badge inside a raw anchor", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`<a href="${LINK_URL}">![Badge][badge]</a>\n\n[badge]: ${IMAGE_URL}`}
      />
    );
    expect(screen.getByRole("link", { name: "Badge" })).toHaveAttribute(
      "href",
      LINK_URL
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(container.querySelectorAll("a a")).toHaveLength(0);
  });

  it("does not nest links when a Markdown link wraps a raw image", () => {
    const { container } = render(
      <PrCommentMarkdown
        text={`[<img src="${IMAGE_URL}" alt="Badge">](${LINK_URL})`}
      />
    );
    expect(screen.getByRole("link", { name: "Badge" })).toHaveAttribute(
      "href",
      LINK_URL
    );
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });
});

describe("PrDescriptionMarkdown links", () => {
  it("renders a non-HTTP link as inert text", () => {
    render(<PrDescriptionMarkdown text="[local](/relative/path)" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("local").tagName).toBe("SPAN");
  });

  it("renders a javascript: link as inert text", () => {
    render(<PrDescriptionMarkdown text="[run](javascript:alert(1))" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("run").tagName).toBe("SPAN");
  });

  it("renders an HTTP link as an external link", () => {
    render(<PrDescriptionMarkdown text={`[the pr](${LINK_URL})`} />);
    const link = screen.getByRole("link", { name: "the pr" });
    expect(link).toHaveAttribute("href", LINK_URL);
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("labels a linked image with its alt text", () => {
    render(
      <PrDescriptionMarkdown text={`[![Diagram](${IMAGE_URL})](${LINK_URL})`} />
    );
    const link = screen.getByRole("link", { name: "Diagram" });
    expect(link).toHaveAttribute("href", LINK_URL);
  });

  it("labels an alt-less linked image as Open image", () => {
    render(<PrDescriptionMarkdown text={`[![](${IMAGE_URL})](${LINK_URL})`} />);
    const link = screen.getByRole("link", { name: "Open image" });
    expect(link).toHaveAttribute("href", LINK_URL);
  });
});

describe("PrDescriptionMarkdown images", () => {
  it("renders an HTTP image as an external image link", () => {
    render(<PrDescriptionMarkdown text={`![Chart](${IMAGE_URL})`} />);
    expect(screen.getByRole("link", { name: "Chart" })).toHaveAttribute(
      "href",
      IMAGE_URL
    );
  });

  it("omits a non-HTTP image, keeping its alt text", () => {
    render(<PrDescriptionMarkdown text="![Local chart](./chart.png)" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Local chart")).toBeInTheDocument();
  });

  it("omits a non-HTTP image without alt text as Image omitted", () => {
    render(<PrDescriptionMarkdown text="![](./chart.png)" />);
    expect(screen.getByText("Image omitted")).toBeInTheDocument();
  });
});

describe("PrDescriptionMarkdown task lists", () => {
  it("labels checked and unchecked task boxes", () => {
    render(<PrDescriptionMarkdown text={"- [x] done\n- [ ] todo"} />);
    const done = screen.getByRole("checkbox", { name: "Completed task" });
    const todo = screen.getByRole("checkbox", { name: "Incomplete task" });
    expect(done).toBeChecked();
    expect(todo).not.toBeChecked();
  });
});

describe("PrDescriptionMarkdown highlights", () => {
  it("marks each passage where it sits in plain text, and nothing else", () => {
    const { container } = render(
      <PrDescriptionMarkdown
        highlights={["second passage", "not in the text"]}
        text={"First line.\n\nThe second passage, then the rest."}
      />
    );
    const marks = [...container.querySelectorAll("mark")];
    expect(marks.map((mark) => mark.textContent)).toEqual(["second passage"]);
    expect(marks[0]?.parentElement).toHaveTextContent(
      "The second passage, then the rest."
    );
  });

  it("marks the whole union of overlapping passages", () => {
    const { container } = render(
      <PrDescriptionMarkdown
        highlights={["alpha beta", "beta gamma"]}
        text="alpha beta gamma delta"
      />
    );
    expect(
      [...container.querySelectorAll("mark")].map((mark) => mark.textContent)
    ).toEqual(["alpha beta gamma"]);
  });

  it("marks nothing when no passage is given", () => {
    const { container } = render(
      <PrDescriptionMarkdown text="The second passage." />
    );
    expect(container.querySelector("mark")).toBeNull();
  });
});
