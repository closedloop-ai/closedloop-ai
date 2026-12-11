export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailAddress(candidate: string): boolean {
  if (candidate.length > 254 || !EMAIL_REGEX.test(candidate)) {
    return false;
  }

  const [localPart, domain] = candidate.split("@");
  if (
    !(localPart && domain) ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..")
  ) {
    return false;
  }

  return domain.split(".").every(isValidDomainLabel);
}

function isValidDomainLabel(label: string): boolean {
  return (
    label.length > 0 &&
    label.length <= 63 &&
    !label.startsWith("-") &&
    !label.endsWith("-") &&
    EMAIL_DOMAIN_LABEL_PATTERN.test(label)
  );
}

const EMAIL_DOMAIN_LABEL_PATTERN = /^[a-z0-9-]+$/i;
