export const STAFF_EMAIL_DOMAIN = "@closedloop.ai";

export function isStaffEmail(email: string | undefined | null): boolean {
  return email?.toLowerCase().endsWith(STAFF_EMAIL_DOMAIN) === true;
}
