import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IssuesView } from "../issues-view";

const captured = vi.hoisted(() => ({ issues: vi.fn() }));

vi.mock("@repo/app/issues/components/issues-index-view", () => ({
  IssuesIndexView: (props: unknown) => {
    captured.issues(props);
    return null;
  },
}));

describe("Desktop Issues host", () => {
  it("ISS-14196 renders the shared list's nests as a tree, like Web", () => {
    render(<IssuesView />);
    expect(captured.issues).toHaveBeenCalledWith(
      expect.objectContaining({ nestedRows: true })
    );
  });
});
