import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Collaborators } from "../collaborators";

afterEach(() => {
  vi.useRealTimers();
});

describe("Collaborators avatar stack", () => {
  it("keeps each initial clear of the next avatar's ring", () => {
    render(
      <TooltipProvider>
        <Collaborators
          people={[
            { key: "dana", name: "Dana Reyes" },
            { key: "priya", name: "Priya Shah" },
          ]}
        />
      </TooltipProvider>
    );

    const stack = screen.getByRole("img", { name: "Dana Reyes, Priya Shah" });
    expect(stack).toHaveClass("-space-x-0.5");
    expect(screen.getByText("D")).toBeInTheDocument();
    expect(screen.getByText("P")).toBeInTheDocument();
    expect(stack.querySelectorAll(".ring-2")).toHaveLength(2);
  });

  it("names each avatar in exactly one tooltip on hover", () => {
    vi.useFakeTimers();
    const names = ["Dana Reyes", "Priya Shah"];
    render(
      <TooltipProvider>
        <Collaborators people={names.map((name) => ({ key: name, name }))} />
      </TooltipProvider>
    );

    const avatars = document.querySelectorAll('[data-slot="avatar"]');
    expect(avatars).toHaveLength(names.length);
    for (const [index, name] of names.entries()) {
      const avatar = avatars[index];
      if (!avatar) {
        throw new Error(`no avatar for ${name}`);
      }
      hoverAvatar(avatar);
      expect(screen.getAllByRole("tooltip")).toHaveLength(1);
      expect(screen.getByRole("tooltip")).toHaveTextContent(name);
      fireEvent.pointerLeave(avatar);
    }
  });
});

describe("Collaborators owner exclusion (ISS-14607)", () => {
  const owner = { key: "closedloop:owner", name: "Dana Reyes" };
  const others = [
    { key: "closedloop:priya", name: "Priya Shah" },
    { key: "github:3", name: "Sam Lee" },
    { key: "github:4", name: "Ana Ito" },
    { key: "github:5", name: "Kai Moss" },
  ];

  function renderStack(
    people: readonly { key: string; name: string }[],
    ownerKey?: string | null
  ) {
    return render(
      <TooltipProvider>
        <Collaborators ownerKey={ownerKey} people={people} />
      </TooltipProvider>
    );
  }

  it("renders the verified-empty value when the owner is the only collaborator", () => {
    renderStack([owner], owner.key);

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("D")).toBeNull();
  });

  it("drops the owner from a mixed list and names only the others", () => {
    renderStack([owner, others[0]!], owner.key);

    expect(screen.getByRole("img", { name: "Priya Shah" })).toBeInTheDocument();
  });

  it("excludes an owner reported under a linked provider alias", () => {
    renderStack([{ ...owner, name: "dana-gh" }, others[0]!], owner.key);

    expect(screen.getByRole("img", { name: "Priya Shah" })).toBeInTheDocument();
  });

  it("counts the +N overflow after the exclusion", () => {
    renderStack([owner, ...others], owner.key);

    expect(
      screen.getByRole("img", {
        name: "Priya Shah, Sam Lee, Ana Ito, Kai Moss",
      })
    ).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
  });

  it("keeps every collaborator on an unassigned row", () => {
    renderStack([owner, others[0]!], null);

    expect(
      screen.getByRole("img", { name: "Dana Reyes, Priya Shah" })
    ).toBeInTheDocument();
  });
});
