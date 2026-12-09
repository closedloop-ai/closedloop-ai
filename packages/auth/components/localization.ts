import type { ClerkProvider } from "@clerk/nextjs";
import type { ComponentProps } from "react";

type AuthLocalization = NonNullable<
  ComponentProps<typeof ClerkProvider>["localization"]
>;

export const authLocalization: AuthLocalization = {
  signIn: {
    start: {
      title: "Welcome to Closedloop",
    },
  },
  signUp: {
    start: {
      title: "Create your account",
    },
  },
  taskChooseOrganization: {
    createOrganization: {
      formButtonSubmit: "Create organization",
    },
  },
  userButton: {
    action__manageAccount: "Settings",
  },
};
