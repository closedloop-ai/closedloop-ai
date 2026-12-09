import { AssigneeAvatar } from "@repo/app/shared/components/assignee-avatar";
import { TEST_USER } from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const ASSIGNED_NAME = "Ada Lovelace";
const UNASSIGNED_NAME = "Unassigned";

describe("AssigneeAvatar accessible name", () => {
  it("names the assignee without hover, in the default linked+tooltip shape", () => {
    render(<AssigneeAvatar assignee={TEST_USER} />);

    expect(screen.getByRole("img", { name: ASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByText(ASSIGNED_NAME)).toBeNull();
  });

  it("names the link wrapping the avatar, which used to announce the initials", () => {
    render(<AssigneeAvatar assignee={TEST_USER} />);

    expect(screen.getByRole("link", { name: ASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByRole("link", { name: "A" })).toBeNull();
  });

  it("names the unassigned state in text, not hue alone", () => {
    render(<AssigneeAvatar assignee={null} />);

    expect(screen.getByRole("img", { name: UNASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByText(UNASSIGNED_NAME)).toBeNull();
  });

  it("keeps the assignee's name when the tooltip and link are both suppressed", () => {
    render(<AssigneeAvatar assignee={TEST_USER} disableLink disableTooltip />);

    expect(screen.getByRole("img", { name: ASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the unassigned name when the tooltip is suppressed", () => {
    render(<AssigneeAvatar assignee={null} disableLink disableTooltip />);

    expect(screen.getByRole("img", { name: UNASSIGNED_NAME })).toBeVisible();
  });

  it("gives the two states different accessible names in one tree", () => {
    render(
      <>
        <AssigneeAvatar assignee={TEST_USER} disableLink disableTooltip />
        <AssigneeAvatar assignee={null} disableLink disableTooltip />
      </>
    );

    const names = screen
      .getAllByRole("img")
      .map((element) => element.getAttribute("aria-label"));
    expect(names).toEqual([ASSIGNED_NAME, UNASSIGNED_NAME]);
  });

  it("removes the avatar from the accessibility tree when decorative", () => {
    render(
      <AssigneeAvatar
        assignee={TEST_USER}
        decorative
        disableLink
        disableTooltip
      />
    );

    expect(screen.queryByRole("img")).toBeNull();
    expect(
      screen.getByText("A").closest("[aria-hidden='true']")
    ).not.toBeNull();
  });
});
