import { avatarImageMockModule } from "@repo/app/test/mocks/avatar-image";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@repo/design-system/components/ui/avatar", (importOriginal) =>
  avatarImageMockModule(importOriginal)
);

import {
  ActivityActorAvatar,
  ActivityActorName,
} from "../../sources/activity-actor";
import { resolveActivityActor } from "../../sources/activity-formatting";
import {
  DANA,
  DANA_NAME,
  HUMAN_ACTOR,
  readyDirectory,
} from "./activity-actor-fixtures";

const ONLY_D = /^D$/;

const WHITESPACE = /\s+/g;

function announced(container: HTMLElement): string {
  const clone = container.cloneNode(true) as HTMLElement;
  for (const hidden of clone.querySelectorAll("[aria-hidden='true']")) {
    hidden.remove();
  }
  return (clone.textContent ?? "").replace(WHITESPACE, " ").trim();
}

function renderRow() {
  const actor = resolveActivityActor(HUMAN_ACTOR, readyDirectory(DANA));
  return render(
    <div>
      <ActivityActorAvatar actor={actor} /> <ActivityActorName actor={actor} />
    </div>
  );
}

describe("Timeline avatar name announcement (ISS-12330)", () => {
  it("hides a photo-less person's initials on the timeline, so the name is read once", () => {
    const { container } = renderRow();
    expect(
      container.querySelector('[data-slot="avatar-fallback"]')
    ).toHaveTextContent(ONLY_D);
    expect(announced(container)).toBe(DANA_NAME);
  });
});
