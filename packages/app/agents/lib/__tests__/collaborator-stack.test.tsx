import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CollaboratorStack } from "../component-meta";

describe("CollaboratorStack", () => {
  it("renders an em dash when there are no authors (honest empty state)", () => {
    render(<CollaboratorStack users={[]} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("exposes the author names as the group's accessible name", () => {
    render(<CollaboratorStack users={["Dana Discoverer", "Edith Editor"]} />);
    const group = screen.getByRole("img");
    expect(group).toHaveAccessibleName("Dana Discoverer, Edith Editor");
  });

  it("shows a +N overflow chip beyond `max`, inside the labelled group", () => {
    const users = ["A One", "B Two", "C Three", "D Four", "E Five"];
    render(<CollaboratorStack max={4} users={users} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(users.join(", "));
    expect(screen.getByText("+1")).toBeInTheDocument();
  });

  it("renders a single author as plain text when singleAsText is set (name is directly visible)", () => {
    render(<CollaboratorStack singleAsText users={["Ada Lovelace"]} />);
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("keeps the avatar stack for 2+ authors even with singleAsText set", () => {
    render(
      <CollaboratorStack
        singleAsText
        users={["Dana Discoverer", "Edith Editor"]}
      />
    );
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "Dana Discoverer, Edith Editor"
    );
  });

  it("keeps the avatar for a single author when singleAsText is not set", () => {
    render(<CollaboratorStack users={["Ada Lovelace"]} />);
    expect(screen.getByRole("img")).toHaveAccessibleName("Ada Lovelace");
  });
});
