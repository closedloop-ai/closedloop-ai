import type { Appearance } from "@clerk/ui";

export const authPageAppearance: Appearance = {
  options: {
    logoPlacement: "none",
  },
  elements: {
    headerSubtitle: "hidden",
    headerTitle: { fontSize: "1.3rem" },
    card: { boxShadow: "none", border: "none", paddingBottom: 0 },
    cardBox: { boxShadow: "none", border: "none" },
    footer: { background: "var(--background)" },
    formButtonPrimary: {
      background: "var(--primary)",
      color: "var(--primary-foreground)",
      backgroundImage: "none",
      height: "2.5rem",
    },
    main: { gap: "0.9rem" },
    buttonArrowIcon: { display: "none" },
    formButtonPrimary__icon: { display: "none" },
  },
};

export const githubFirstAuthPageAppearance: Appearance = {
  ...authPageAppearance,
  elements: {
    ...authPageAppearance.elements,

    socialButtonsBlockButton__github: {
      background: "var(--primary)",
      color: "var(--primary-foreground)",
      backgroundImage: "none",
      borderColor: "transparent",
      height: "2.5rem",
    },
    socialButtonsBlockButtonText__github: {
      color: "var(--primary-foreground)",
      fontWeight: "600",
    },
    socialButtonsProviderIcon__github: {
      filter: "brightness(0) invert(1)",
    },

    socialButtonsBlockButton__google: {
      background: "var(--background)",
      color: "var(--foreground)",
      backgroundImage: "none",
      borderColor: "var(--border)",
      height: "2.5rem",
    },
    socialButtonsBlockButtonText__google: {
      color: "var(--foreground)",
      fontWeight: "400",
    },

    formButtonPrimary: {
      background: "var(--secondary)",
      color: "var(--secondary-foreground)",
      backgroundImage: "none",
      borderColor: "transparent",
      height: "2.5rem",
      ".cl-taskChooseOrganization-root:has(.cl-form) &": {
        background: "var(--primary)",
        color: "var(--primary-foreground)",
      },
    },

    dividerRow: { opacity: "0.85" },
    dividerText: { color: "var(--muted-foreground)", fontSize: "0.75rem" },

    footerAction__signOut: {
      ".cl-taskChooseOrganization-root:has(.cl-form) &": { display: "none" },
    },
  },
};

export const embeddedProfileAppearance: Appearance = {
  elements: {
    rootBox: { width: "100%" },
    card: {
      boxShadow: "none",
      border: "none",
      background: "transparent",
    },
    cardBox: {
      boxShadow: "none",
      border: "none",
      background: "transparent",
    },
    navbar: {
      borderRight: "1px solid var(--border)",
    },
    navbarButton: {
      color: "var(--foreground)",
      "&:hover": { background: "var(--muted)" },
    },
    navbarButton__active: {
      background: "var(--muted)",
      color: "var(--accent-foreground)",
    },
    navbarButtonIcon: {
      color: "var(--muted-foreground)",
    },
    formFieldInput: {
      background: "var(--input)",
      borderColor: "var(--input-border)",
      borderRadius: "var(--radius)",
      "&:focus": {
        borderColor: "var(--ring)",
        boxShadow: "0 0 0 3px var(--ring)",
      },
    },
    formButtonPrimary: {
      background: "var(--primary)",
      color: "var(--primary-foreground)",
      backgroundImage: "none",
    },
    profileSectionPrimaryButton: {
      background: "transparent",
      color: "var(--foreground)",
      backgroundImage: "none",
      "&:hover": { background: "var(--muted)" },
    },
    badge: {
      background: "color-mix(in oklab, var(--muted) 70%, transparent)",
      color: "var(--muted-foreground)",
      borderColor: "var(--border)",
      borderRadius: "9999px",
      fontSize: "0.75rem",
    },
    membersPageInviteButton: {
      background: "var(--primary)",
      color: "var(--primary-foreground)",
      backgroundImage: "none",
    },
  },
};

export const embeddedOrganizationProfileAppearance: Appearance = {
  elements: {
    ...embeddedProfileAppearance.elements,
    formField__slug: { display: "none" },
    formFieldLabel__slug: { display: "none" },
  },
};
