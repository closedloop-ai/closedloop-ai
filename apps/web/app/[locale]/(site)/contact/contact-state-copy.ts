import type { ContactFormCopy } from "@repo/app/marketing/contact/components/contact-form";

export const CONTACT_STATE_COPY = {
  submittingLabel: "Sending…",
  sentTitle: "Thanks, we'll be in touch.",
  errorTitle: "Oops, something went wrong",
} as const satisfies Omit<ContactFormCopy, "submitLabel">;
