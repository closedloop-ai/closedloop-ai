import { isValidEmailAddress } from "../../shared/lib/email-address";

export type CollectedEmails = {
  valid: string[];
  invalid: string[];
};

export function collectEmails(rawEmails: Iterable<string>): CollectedEmails {
  const valid = new Set<string>();
  const invalid = new Set<string>();

  for (const raw of rawEmails) {
    const email = raw.trim().toLowerCase();
    if (!email) {
      continue;
    }
    if (isValidEmailAddress(email)) {
      valid.add(email);
    } else {
      invalid.add(email);
    }
  }

  return { valid: [...valid], invalid: [...invalid] };
}
