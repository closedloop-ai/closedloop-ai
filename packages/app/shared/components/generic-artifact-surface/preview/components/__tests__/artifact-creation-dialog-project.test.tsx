import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ArtifactKind } from "../../fixtures";
import type { ArtifactCreationConfig } from "../artifact-creation";
import {
  CreationHarness,
  createSpy,
  lastCreateCall,
} from "./support/creation-dialog-harness";
import { FLOW_TIMEOUT_MS } from "./support/flow-timeouts";

const SPRINT_PROJECT = /8\/10-14/;

const noProjectConfig: ArtifactCreationConfig = {
  defaultProject: "",
  description: "Create an issue.",
  kind: ArtifactKind.Issue,
  noun: "issue",
  slugPrefix: "ISS",
};

describe("AddArtifactDialog empty project", {
  timeout: FLOW_TIMEOUT_MS,
}, () => {
  it("labels the picker Project and submits a trimmed title with no project when the default is empty", async () => {
    const user = userEvent.setup();
    const onCreate = createSpy();
    render(<CreationHarness config={noProjectConfig} onCreate={onCreate} />);

    expect(screen.getByText("Project")).toBeInTheDocument();
    await user.type(
      screen.getByRole("textbox", { name: "Issue title" }),
      " T "
    );
    await user.click(screen.getByRole("button", { name: "Create issue" }));

    const [values] = lastCreateCall(onCreate);
    expect(values.project).toBeNull();
    expect(values.title).toBe("T");
  });

  it("shows and submits a default project the mock list does not name", async () => {
    const user = userEvent.setup();
    const onCreate = createSpy();
    render(
      <CreationHarness
        config={{ ...noProjectConfig, defaultProject: "8/10-14" }}
        onCreate={onCreate}
      />
    );

    const picker = screen.getByRole("button", { name: "Set project…" });
    expect(picker).toHaveTextContent("8/10-14");
    await user.click(picker);
    const option = await screen.findByRole("option", { name: SPRINT_PROJECT });
    expect(option.querySelector(".lucide-check")).not.toBeNull();
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Issue title" }), "T");
    await user.click(screen.getByRole("button", { name: "Create issue" }));

    const [values] = lastCreateCall(onCreate);
    expect(values.project).toBe("8/10-14");
  });
});
