import type { TeamModalProps } from "@repo/app/teams/components/team-modal";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamModal } from "../team-modal";
import { TEAM } from "./support/use-team-modal-mocks";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  sharedProps: vi.fn<(props: TeamModalProps) => void>(),
}));

vi.mock("@repo/app/teams/components/team-modal", () => ({
  TeamModal: (props: TeamModalProps) => {
    mocks.sharedProps(props);
    return null;
  },
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("web TeamModal", () => {
  it("opens the created team's projects in the current org", () => {
    render(<TeamModal onOpenChange={vi.fn()} open />);

    const [[props]] = mocks.sharedProps.mock.calls;
    expect(mocks.navigate).not.toHaveBeenCalled();
    props.onCreated?.(TEAM);

    expect(mocks.navigate).toHaveBeenCalledWith(
      `/acme/teams/${TEAM.id}/projects`
    );
  });
});
