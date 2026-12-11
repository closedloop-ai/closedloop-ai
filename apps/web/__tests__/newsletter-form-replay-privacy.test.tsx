// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { NewsletterForm } from "@/app/[locale]/(site)/components/home/newsletter-form";

const SUBMITTED_EMAIL = "visitor@example.com";

afterEach(() => {
  cleanup();
});

describe("the newsletter form under session replay", () => {
  test("does not render the submitted email as page text", () => {
    const { container } = render(<NewsletterForm />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: SUBMITTED_EMAIL },
    });
    fireEvent.click(screen.getByRole("button"));

    expect(container.querySelector("form")).toBeNull();
    expect(container.textContent).not.toContain(SUBMITTED_EMAIL);
  });
});
