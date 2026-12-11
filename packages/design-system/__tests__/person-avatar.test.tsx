import {
  PersonAvatar,
  PersonOverflowChip,
  PersonOverflowChipAccessibility,
} from "@closedloop-ai/design-system/components/ui/person-avatar";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hoverAvatar } from "./support/avatar-hover";
import {
  FailedImage,
  LoadedImage,
  PERSON_AVATAR_TEST_URL,
} from "./support/avatar-images";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PersonAvatar", () => {
  it("shows the photo when its image loads", () => {
    vi.stubGlobal("Image", LoadedImage);
    render(
      <PersonAvatar avatarUrl={PERSON_AVATAR_TEST_URL} name="Avery Carter" />
    );

    expect(
      document.querySelector('img[data-slot="avatar-image"]')
    ).toHaveAttribute("src", PERSON_AVATAR_TEST_URL);
    expect(screen.queryByText("A")).not.toBeInTheDocument();
  });

  it("shows initials with no photo URL", () => {
    render(<PersonAvatar name="Avery Carter" />);

    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("shows initials when the image reports a load failure", async () => {
    FailedImage.errorsDispatched = 0;
    vi.stubGlobal("Image", FailedImage);
    render(
      <PersonAvatar avatarUrl={PERSON_AVATAR_TEST_URL} name="Avery Carter" />
    );

    await waitFor(() => {
      expect(FailedImage.errorsDispatched).toBeGreaterThan(0);
      expect(screen.getByText("A")).toBeInTheDocument();
      expect(
        document.querySelector('img[data-slot="avatar-image"]')
      ).toBeNull();
    });
  });

  it("restores initials when a loaded photo disappears on rerender", () => {
    vi.stubGlobal("Image", LoadedImage);
    const { rerender } = render(
      <PersonAvatar avatarUrl={PERSON_AVATAR_TEST_URL} name="Avery Carter" />
    );
    expect(screen.queryByText("A")).not.toBeInTheDocument();

    act(() => {
      rerender(<PersonAvatar name="Avery Carter" />);
    });

    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("names itself only when requested and can be decorative beside a name", () => {
    const { rerender } = render(
      <PersonAvatar ariaLabel="Avery Carter" name="Avery Carter" role="img" />
    );
    expect(screen.getByRole("img", { name: "Avery Carter" })).toBeVisible();

    rerender(<PersonAvatar decorative name="Avery Carter" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(
      screen.getByText("A").closest("[aria-hidden='true']")
    ).not.toBeNull();
  });
  it("reveals the name when a pointer hovers a photo-less avatar", () => {
    vi.useFakeTimers();
    render(<PersonAvatar name="Avery Carter" />);

    hoverAvatar(avatarElement());

    expect(screen.getByRole("tooltip")).toHaveTextContent("Avery Carter");
  });

  it("still names a decorative avatar on hover once its photo loads", () => {
    vi.useFakeTimers();
    vi.stubGlobal("Image", LoadedImage);
    render(
      <PersonAvatar
        avatarUrl={PERSON_AVATAR_TEST_URL}
        decorative
        name="Avery Carter"
      />
    );
    expect(
      document.querySelector('img[data-slot="avatar-image"]')
    ).not.toBeNull();

    hoverAvatar(avatarElement());

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Avery Carter");
  });

  it("draws a caller's fallback node in place of the initial", () => {
    render(
      <PersonAvatar
        fallback={<svg data-testid="glyph" />}
        name="Avery Carter"
      />
    );

    expect(screen.getByTestId("glyph")).toBeInTheDocument();
    expect(screen.queryByText("A")).toBeNull();
  });

  it("adds no tooltip where the caller supplies one or the name is blank", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <PersonAvatar name="Avery Carter" nameTooltip={false} />
    );
    hoverAvatar(avatarElement());
    expect(screen.queryByRole("tooltip")).toBeNull();

    rerender(<PersonAvatar name="  " />);
    hoverAvatar(avatarElement());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("PersonOverflowChip", () => {
  const HIDDEN = [{ name: "Blake Diaz" }, { name: "Casey Ford" }];
  const HIDDEN_NAMES = "Blake Diaz, Casey Ford";

  it("counts the hidden people and lists them on hover", () => {
    vi.useFakeTimers();
    render(
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Unlabelled}
        people={HIDDEN}
      />
    );

    hoverAvatar(screen.getByText("+2"));

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(HIDDEN_NAMES);
  });

  it("is an image named by the hidden people when named", () => {
    render(
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Named}
        people={HIDDEN}
      />
    );

    expect(screen.getByRole("img", { name: HIDDEN_NAMES })).toHaveTextContent(
      "+2"
    );
  });

  it("stays out of the accessibility tree when decorative or unlabelled", () => {
    const { rerender } = render(
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Decorative}
        people={HIDDEN}
      />
    );
    expect(screen.getByText("+2")).toHaveAttribute("aria-hidden", "true");

    rerender(
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Unlabelled}
        people={HIDDEN}
      />
    );
    expect(screen.getByText("+2")).not.toHaveAttribute("aria-label");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders nothing when no one is hidden", () => {
    const { container } = render(
      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Named}
        people={[]}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });
});

function avatarElement(): Element {
  const avatar = document.querySelector('[data-slot="avatar"]');
  if (!avatar) {
    throw new Error("no avatar rendered");
  }
  return avatar;
}
