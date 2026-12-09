import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrDescriptionMarkdown } from "../pr-description-markdown";

const IMAGE_URL = "https://example.com/shot.png";
const LINK_URL = "https://example.com/pr";

describe("PrDescriptionMarkdown (prototype preview) links", () => {
  it("renders an HTTP link as an external link", () => {
    render(<PrDescriptionMarkdown text={`[the pr](${LINK_URL})`} />);
    const link = screen.getByRole("link", { name: "the pr" });
    expect(link).toHaveAttribute("href", LINK_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("renders a non-HTTP link as inert text", () => {
    render(<PrDescriptionMarkdown text="[local](/relative/path)" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("local")).toBeInTheDocument();
  });

  it("flattens a linked image into an icon label inside the outer link", () => {
    render(
      <PrDescriptionMarkdown text={`[![Diagram](${IMAGE_URL})](${LINK_URL})`} />
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", LINK_URL);
    expect(links[0]).toHaveTextContent("Diagram");
  });

  it("labels an alt-less linked image as Open image", () => {
    render(<PrDescriptionMarkdown text={`[![](${IMAGE_URL})](${LINK_URL})`} />);
    expect(screen.getByRole("link", { name: "Open image" })).toHaveAttribute(
      "href",
      LINK_URL
    );
  });

  it("finds and flattens an image nested inside emphasis in a link", () => {
    render(
      <PrDescriptionMarkdown
        text={`[see *![Nested](${IMAGE_URL}) here*](${LINK_URL})`}
      />
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("see Nested here");
    expect(links[0].querySelector("em")).not.toBeNull();
  });
});

describe("PrDescriptionMarkdown (prototype preview) images", () => {
  it("renders an HTTP image as an external image link", () => {
    render(<PrDescriptionMarkdown text={`![Chart](${IMAGE_URL})`} />);
    expect(screen.getByRole("link", { name: "Chart" })).toHaveAttribute(
      "href",
      IMAGE_URL
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("labels an alt-less HTTP image as Open image", () => {
    render(<PrDescriptionMarkdown text={`![  ](${IMAGE_URL})`} />);
    expect(
      screen.getByRole("link", { name: "Open image" })
    ).toBeInTheDocument();
  });

  it.each([
    ["![Local chart](./chart.png)", "Local chart"],
    ["![](./chart.png)", "Image omitted"],
  ])("omits non-HTTP image %s as text", (text, copy) => {
    render(<PrDescriptionMarkdown text={text} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(copy)).toBeInTheDocument();
  });
});

describe("PrDescriptionMarkdown (prototype preview) structure", () => {
  it("demotes headings: h1 to h4, h2 to h5, h3 and below to h6", () => {
    const { container } = render(
      <PrDescriptionMarkdown
        className="desc"
        text={
          "# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six"
        }
      />
    );
    expect(screen.getByRole("heading", { name: "One", level: 4 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Two", level: 5 })).toBeTruthy();
    for (const name of ["Three", "Four", "Five", "Six"]) {
      expect(screen.getByRole("heading", { name, level: 6 })).toBeTruthy();
    }
    expect(container.querySelector(".desc")).not.toBeNull();
  });

  it("labels checked and unchecked task boxes and disables them", () => {
    render(<PrDescriptionMarkdown text={"- [x] done\n- [ ] todo"} />);
    const done = screen.getByRole("checkbox", { name: "Completed task" });
    const todo = screen.getByRole("checkbox", { name: "Incomplete task" });
    expect(done).toBeChecked();
    expect(done).toBeDisabled();
    expect(todo).not.toBeChecked();
  });

  it("keeps single line breaks as breaks", () => {
    const { container } = render(
      <PrDescriptionMarkdown text={"line one\nline two"} />
    );
    expect(container.querySelector("br")).not.toBeNull();
  });
});
