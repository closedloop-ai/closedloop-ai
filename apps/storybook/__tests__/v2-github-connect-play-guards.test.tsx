import {
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DesktopSignInFraming,
} from "@repo/api/src/types/desktop-authorize-url";
import { composeStory } from "@storybook/react";
import { describe, expect, it } from "vitest";
import meta, { Email } from "../stories/surfaces-v2/v2-github-connect.stories";

function clerkEmbed(): string | null | undefined {
  return document.body
    .querySelector("[data-clerk-hosted]")
    ?.getAttribute("data-clerk-hosted");
}

describe("GitHub Connect email method", () => {
  it("renders Clerk's sign-up embed by default", async () => {
    await composeStory(Email, meta).run();
    expect(clerkEmbed()).toBe("SignUp");
  });

  it("renders Clerk's sign-in embed for the sign-in framing", async () => {
    const search = {
      ...Email.parameters?.search,
      [DESKTOP_AUTHORIZE_QUERY_PARAMS.framing]: DesktopSignInFraming.SignIn,
    };
    await composeStory(
      { ...Email, parameters: { ...Email.parameters, search } },
      meta
    ).run();
    expect(clerkEmbed()).toBe("SignIn");
  });
});
