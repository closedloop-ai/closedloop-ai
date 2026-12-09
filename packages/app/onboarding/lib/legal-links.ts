import {
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
} from "../../shared/lib/legal-links";

const TRAILING_SLASH = /\/$/;

export const DEFAULT_WEB_ORIGIN = "https://closedloop.ai";

export function resolveWebOrigin(): string {
  const configured =
    typeof process === "undefined"
      ? undefined
      : process.env.NEXT_PUBLIC_WEB_URL;
  return (configured || DEFAULT_WEB_ORIGIN).replace(TRAILING_SLASH, "");
}

function webHref(path: string): string {
  try {
    return new URL(path, resolveWebOrigin()).toString();
  } catch {
    return new URL(path, DEFAULT_WEB_ORIGIN).toString();
  }
}

export function privacyPolicyHref(): string {
  return webHref(LEGAL_PRIVACY_PATH);
}

export function termsOfServiceHref(): string {
  return webHref(LEGAL_TERMS_PATH);
}

export function contactHref(): string {
  return webHref(CONTACT_PATH);
}

const CONTACT_PATH = "/contact";
