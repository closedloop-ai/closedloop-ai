import { screen } from "@testing-library/react";
import { type ComponentProps, useCallback, useState } from "react";
import { genericArtifacts } from "../../../fixtures";
import { GenericArtifactDetailShell } from "../../generic-artifact-detail-shell";

type ShellProps = ComponentProps<typeof GenericArtifactDetailShell>;

export const shellArtifact = genericArtifacts[0]!;
export const otherShellArtifact = genericArtifacts[1]!;

export const ACTIVITY_PANEL = "Activity panel";

export const lightPanels = {
  details: <p>Details panel</p>,
  sessions: <p>Sessions panel</p>,
  activity: <p>{ACTIVITY_PANEL}</p>,
};

export function ShellHarness({
  initialOpen = false,
  onCommentsOpenChange,
  ...props
}: Partial<Omit<ShellProps, "commentsOpen">> & { initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      onCommentsOpenChange?.(next);
    },
    [onCommentsOpenChange]
  );
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Open rail
      </button>
      <GenericArtifactDetailShell
        artifact={shellArtifact}
        commentsOpen={open}
        onCommentsOpenChange={handleOpenChange}
        panels={lightPanels}
        {...props}
      />
    </>
  );
}

export function commentsRail() {
  return screen.queryByRole("complementary", { hidden: true });
}

export function commentsLayoutMode() {
  return screen
    .getByRole("tablist", { hidden: true, name: "Artifact detail sections" })
    .closest("[data-comments-layout]")
    ?.getAttribute("data-comments-layout");
}
