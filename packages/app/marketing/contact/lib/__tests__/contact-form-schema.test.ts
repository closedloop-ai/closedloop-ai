import { describe, expect, it } from "vitest";
import {
  CONTACT_EMAIL_INPUT_PATTERN,
  CONTACT_FORM_MAX_LENGTH,
  ContactFormField,
  contactFormSubmissionSchema,
} from "../contact-form-schema";

const VALID = {
  [ContactFormField.FirstName]: "Ada",
  [ContactFormField.LastName]: "Lovelace",
  [ContactFormField.Email]: "ada@example.test",
  [ContactFormField.Company]: "Analytical Engines",
  [ContactFormField.EngineerCount]: "12",
  [ContactFormField.Message]: "Hello",
};

const asBrowserPattern = (pattern: string) =>
  new RegExp(`^(?:${pattern})$`, "v");

const accepts = (field: ContactFormField, value: string) =>
  contactFormSubmissionSchema.safeParse({ ...VALID, [field]: value }).success;

describe("contact form native constraints", () => {
  it.each([
    ["a@b", false],
    ["ada@localhost", false],
    [".ada@example.test", false],
    ["a..b@example.test", false],
    ["ada@example.test", true],
    ["a.b+c@x-y.io", true],
  ])("the email pattern and the schema agree on %s", (email, valid) => {
    expect(accepts(ContactFormField.Email, email)).toBe(valid);
    expect(asBrowserPattern(CONTACT_EMAIL_INPUT_PATTERN).test(email)).toBe(
      valid
    );
  });

  it.each([
    ContactFormField.FirstName,
    ContactFormField.LastName,
    ContactFormField.Company,
    ContactFormField.Message,
  ])("the %s maxLength is the schema's limit", (field) => {
    const limit = CONTACT_FORM_MAX_LENGTH[field] ?? 0;

    expect(accepts(field, "a".repeat(limit))).toBe(true);
    expect(accepts(field, "a".repeat(limit + 1))).toBe(false);
  });

  it("caps the engineer count to digits that are always a safe integer", () => {
    const digits = CONTACT_FORM_MAX_LENGTH[ContactFormField.EngineerCount] ?? 0;

    expect(accepts(ContactFormField.EngineerCount, "9".repeat(digits))).toBe(
      true
    );
  });
});
