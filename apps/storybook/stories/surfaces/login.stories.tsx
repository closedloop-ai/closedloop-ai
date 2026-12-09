import { AuthMethods } from "@repo/app/onboarding/components/auth-methods";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import Image from "next/image";
import { fn } from "storybook/test";

const LOGIN_COPY = {
  heading: "Welcome to Closedloop",
  emailCtaLabel: "Continue with email",
  signUpPrompt: "Don't have an account?",
  signUpCta: "Sign up",
} as const;

type LoginScreenProps = {
  heading?: string;
  emailCtaLabel?: string;
  showFooter?: boolean;
  pending?: boolean;
  showShowcase?: boolean;
};

const SignInCard = ({
  emailCtaLabel,
  heading,
  pending,
  showFooter,
}: Required<Omit<LoginScreenProps, "showShowcase">>) => (
  <div className="w-full">
    <h1 className="text-center font-semibold text-2xl">{heading}</h1>

    <div className="mt-8">
      <AuthMethods
        emailCtaLabel={emailCtaLabel}
        onSelect={fn()}
        pendingMethod={pending ? "github" : null}
      />
    </div>

    <p className="mt-6 text-center text-muted-foreground text-sm">
      {LOGIN_COPY.signUpPrompt}{" "}
      <Button
        asChild
        className="h-auto p-0 align-baseline font-medium"
        variant="linkForeground"
      >
        <a href="/sign-up">{LOGIN_COPY.signUpCta}</a>
      </Button>
    </p>

    {showFooter ? (
      <div className="mt-8 flex items-center justify-center gap-4 text-muted-foreground text-xs">
        <span>Privacy</span>
        <span>Terms</span>
      </div>
    ) : null}
  </div>
);

const LoginScreen = ({
  emailCtaLabel = LOGIN_COPY.emailCtaLabel,
  heading = LOGIN_COPY.heading,
  pending = false,
  showFooter = true,
  showShowcase = true,
}: LoginScreenProps) => (
  <main className="relative grid min-h-dvh lg:grid-cols-2">
    <div className="flex min-h-dvh flex-col overflow-y-auto px-6 py-10 lg:px-10">
      <span className="inline-flex self-start">
        <Image
          alt="Closedloop logo"
          className="dark:hidden"
          height={30}
          src="/app-public/logo.svg"
          width={200}
        />
        <Image
          alt="Closedloop logo"
          className="hidden dark:block"
          height={30}
          src="/app-public/logo-dark.svg"
          width={200}
        />
      </span>

      <div className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-sm">
          <SignInCard
            emailCtaLabel={emailCtaLabel}
            heading={heading}
            pending={pending}
            showFooter={showFooter}
          />
        </div>
      </div>
    </div>

    {showShowcase ? (
      <div className="hidden h-full p-3 lg:block">
        <div
          className="flex h-full w-full items-end justify-end overflow-hidden rounded-2xl pl-12"
          style={{ background: "var(--brand-gradient)" }}
        >
          <Image
            alt="Closedloop product screenshot"
            className="max-h-full w-auto object-contain"
            height={920}
            priority
            src="/app-public/sign-in-screenshot.png"
            width={993}
          />
        </div>
      </div>
    ) : null}
  </main>
);

const meta = {
  title: "Surfaces v1.0/Login",
  component: LoginScreen,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    heading: { control: "text", table: { category: "Content" } },
    emailCtaLabel: { control: "text", table: { category: "Content" } },
    showFooter: {
      control: "boolean",
      description: "Privacy and Terms chrome. Not interactive by design.",
      table: { category: "Composition" },
    },
    showShowcase: {
      control: "boolean",
      description:
        "The gradient panel. The real layout hides it below lg, so off is the mobile arrangement.",
      table: { category: "Composition" },
    },
    pending: {
      control: "boolean",
      description:
        "Everything disabled, AuthMethods' own pendingMethod state while a submission is in flight.",
      table: { category: "State" },
    },
  },
  args: {
    heading: LOGIN_COPY.heading,
    emailCtaLabel: LOGIN_COPY.emailCtaLabel,
    showFooter: true,
    showShowcase: true,
    pending: false,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
  },
} satisfies Meta<typeof LoginScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Narrow: Story = {
  name: "Narrow (no showcase)",
  args: { showShowcase: false },
  parameters: { viewport: { defaultViewport: "md" } },
};

export const Pending: Story = {
  args: { pending: true },
};
