"use client";

import { SignIn as ClerkSignIn } from "@clerk/nextjs";
import type { ComponentProps } from "react";
import { githubFirstAuthPageAppearance } from "./appearance";

type SignInProps = {
  initialValues?: ComponentProps<typeof ClerkSignIn>["initialValues"];
  forceRedirectUrl?: string;
  signUpForceRedirectUrl?: string;
  routing?: "hash";
};

export const SignIn = ({
  forceRedirectUrl,
  signUpForceRedirectUrl,
  routing,
  initialValues,
}: SignInProps = {}) => (
  <ClerkSignIn
    appearance={githubFirstAuthPageAppearance}
    forceRedirectUrl={forceRedirectUrl}
    initialValues={initialValues}
    routing={routing}
    signUpForceRedirectUrl={signUpForceRedirectUrl}
  />
);
