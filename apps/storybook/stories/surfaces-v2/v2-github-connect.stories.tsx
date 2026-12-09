import {
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
  providerForSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { SignIn } from "@repo/auth/components/sign-in";
import { SignUp } from "@repo/auth/components/sign-up";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { GitHubConnectRedirectClient } from "@/app/(unauthenticated)/connect/github/github-connect-redirect-client";
import { env } from "@/env";
import {
  handoffFailureTitle,
  handoffWaitingTitle,
} from "@/lib/auth-transition-copy";
import {
  AUTH_TRANSITION_TIMEOUT_MS,
  buildSignInFallbackHref,
  DESKTOP_SIGN_IN_PROVIDER_LABEL,
  GITHUB_CONNECT_REDIRECT_PARAM,
  resolveDesktopSignInFramingFromSearchParams,
  resolveDesktopSignInMethodFromSearchParams,
  resolveGitHubConnectRedirectFromSearchParams,
} from "@/lib/github-connect-redirect";
import { AuthPage, withClerkState, withFastForward } from "./auth-page";

type Search = Record<string, string>;

const GITHUB_SEARCH: Search = {
  provider: DesktopSignInMethod.GitHub,
  [GITHUB_CONNECT_REDIRECT_PARAM]: "/settings/integrations/desktop/authorize",
};
const GITHUB_LABEL =
  DESKTOP_SIGN_IN_PROVIDER_LABEL[DesktopSignInProvider.GitHub];

function ConnectGitHubPage({ search }: { search: Search }) {
  const target = resolveGitHubConnectRedirectFromSearchParams(
    search,
    env.NEXT_PUBLIC_APP_URL
  );
  const provider = providerForSignInMethod(
    resolveDesktopSignInMethodFromSearchParams(search)
  );
  if (!provider) {
    if (
      resolveDesktopSignInFramingFromSearchParams(search) ===
      DesktopSignInFraming.SignIn
    ) {
      return (
        <SignIn
          forceRedirectUrl={target}
          routing="hash"
          signUpForceRedirectUrl={target}
        />
      );
    }
    return (
      <SignUp
        forceRedirectUrl={target}
        routing="hash"
        signInForceRedirectUrl={target}
      />
    );
  }
  return (
    <GitHubConnectRedirectClient
      fallbackSignInHref={buildSignInFallbackHref(target)}
      provider={provider}
      redirectUrlComplete={target}
    />
  );
}

const meta = {
  title: "Surfaces/Sign In/GitHub Connect",
  tags: ["stable"],
  render: (_args, { parameters }) => (
    <AuthPage>
      <ConnectGitHubPage
        search={(parameters.search as Search | undefined) ?? GITHUB_SEARCH}
      />
    </AuthPage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: handoffWaitingTitle(GITHUB_LABEL),
      })
    ).toBeInTheDocument();
  },
};

export const Google: Story = {
  parameters: {
    search: { ...GITHUB_SEARCH, provider: DesktopSignInMethod.Google },
  },
};

export const Email: Story = {
  parameters: {
    search: { ...GITHUB_SEARCH, provider: DesktopSignInMethod.Email },
  },
};

export const Stalled: Story = {
  decorators: [withFastForward([AUTH_TRANSITION_TIMEOUT_MS])],
  play: async ({ canvasElement }) => {
    const panel = within(await within(canvasElement).findByRole("status"));
    await expect(await panel.findByRole("link")).toBeInTheDocument();
  },
};

export const Unanswered: Story = {
  decorators: [
    withFastForward([AUTH_TRANSITION_TIMEOUT_MS, DEFAULT_API_TIMEOUT_MS]),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: handoffFailureTitle(GITHUB_LABEL),
      })
    ).toBeInTheDocument();
  },
};

export const Refused: Story = {
  decorators: [
    withClerkState({
      sso: () => Promise.reject(new Error("Clerk refused the redirect")),
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: handoffFailureTitle(GITHUB_LABEL),
      })
    ).toBeInTheDocument();
  },
};

export const NeverStarted: Story = {
  decorators: [
    withFastForward([AUTH_TRANSITION_TIMEOUT_MS]),
    withClerkState({ loaded: false }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", {
        name: handoffFailureTitle(GITHUB_LABEL),
      })
    ).toBeInTheDocument();
  },
};
