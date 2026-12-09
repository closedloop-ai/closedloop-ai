// @vitest-environment jsdom

import { createRequire } from "node:module";
import { githubFirstAuthPageAppearance } from "@repo/auth/components/appearance";
import { authLocalization } from "@repo/auth/components/localization";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

type EmotionClassNames = ComponentType<{
  children: (api: { css: (...styles: unknown[]) => string }) => ReactNode;
}>;

const clerkUiRequire = createRequire(
  createRequire(import.meta.url).resolve("@clerk/ui/package.json")
);
const { ClassNames } = clerkUiRequire("@emotion/react") as {
  ClassNames: EmotionClassNames;
};

const clerkDefaults = clerkUiRequire("@clerk/localizations") as Record<
  string,
  unknown
>;

const ORGANIZATION_TASK_ROOT = "cl-taskChooseOrganization-root";
const SIGN_UP_CARD_ROOT = "cl-signUp-root";
const SUBMIT = "submit";

const PRIMARY_FILL = "var(--primary)";
const PRIMARY_TEXT = "var(--primary-foreground)";
const SECONDARY_FILL = "var(--secondary)";
const SECONDARY_TEXT = "var(--secondary-foreground)";

const shippedElements: Record<string, unknown> =
  githubFirstAuthPageAppearance.elements ?? {};
const submitRule = shippedElements.formButtonPrimary;

function SubmitButton({ rootClassName }: { rootClassName: string }) {
  return (
    <ClassNames>
      {({ css }) => (
        <div className={rootClassName}>
          <form className="cl-form">
            <button
              className={`cl-formButtonPrimary ${css(submitRule)}`}
              data-testid={SUBMIT}
              type="submit"
            />
          </form>
        </div>
      )}
    </ClassNames>
  );
}

function renderedTreatment(): { background: string; color: string } {
  const style = getComputedStyle(screen.getByTestId(SUBMIT));

  return { background: style.background, color: style.color };
}

afterEach(() => {
  cleanup();
});

describe("organization-setup task — submit treatment (ISS-10969)", () => {
  it("paints the task's create submit as the page's primary action", () => {
    render(<SubmitButton rootClassName={ORGANIZATION_TASK_ROOT} />);

    const treatment = renderedTreatment();

    expect(treatment.background).toContain(PRIMARY_FILL);
    expect(treatment.color).toContain(PRIMARY_TEXT);
  });

  it("leaves the sign-up card's own submit demoted to secondary", () => {
    render(<SubmitButton rootClassName={SIGN_UP_CARD_ROOT} />);

    const treatment = renderedTreatment();

    expect(treatment.background).toContain(SECONDARY_FILL);
    expect(treatment.color).toContain(SECONDARY_TEXT);
  });
});

describe("organization-setup task — copy (ISS-10969)", () => {
  it("names the action the screen performs instead of Clerk's generic Continue", () => {
    expect(
      authLocalization.taskChooseOrganization?.createOrganization
        ?.formButtonSubmit
    ).toBe("Create organization");
  });

  it("is replacing a Clerk default that differs", () => {
    const enUS = clerkDefaults.enUS as {
      taskChooseOrganization?: {
        createOrganization?: { formButtonSubmit?: string };
      };
    };

    expect(
      enUS.taskChooseOrganization?.createOrganization?.formButtonSubmit
    ).toBe("Continue");
  });
});
