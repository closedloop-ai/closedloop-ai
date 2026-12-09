"use client";

import { SignUp as ClerkSignUp } from "@clerk/nextjs";
import type { ComponentProps } from "react";
import { githubFirstAuthPageAppearance } from "./appearance";

type SignUpProps = {
  initialValues?: ComponentProps<typeof ClerkSignUp>["initialValues"];
  forceRedirectUrl?: string;
  signInForceRedirectUrl?: string;
  routing?: "hash";
};

export const SignUp = ({
  forceRedirectUrl,
  signInForceRedirectUrl,
  routing,
  initialValues,
}: SignUpProps = {}) => (
  <ClerkSignUp
    appearance={githubFirstAuthPageAppearance}
    forceRedirectUrl={forceRedirectUrl}
    initialValues={initialValues}
    routing={routing}
    signInForceRedirectUrl={signInForceRedirectUrl}
  />
);
