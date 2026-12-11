"use client";

import {
  ContactForm,
  type ContactFormCopy,
} from "@repo/app/marketing/contact/components/contact-form";
import type { ContactFormSubmission } from "@repo/app/marketing/contact/lib/contact-form-schema";

export const CONTACT_ENDPOINT = "/api/contact";

type ContactFormPanelProps = {
  readonly copy: ContactFormCopy;
};

export const ContactFormPanel = ({ copy }: ContactFormPanelProps) => (
  <ContactForm copy={copy} onSubmit={submitContactForm} />
);

export const submitContactForm = async (
  submission: ContactFormSubmission
): Promise<void> => {
  const response = await fetch(CONTACT_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(submission),
  });
  if (!response.ok) {
    throw new Error(`contact send failed with ${response.status}`);
  }
};
