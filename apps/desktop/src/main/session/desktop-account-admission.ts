import type { SignedInUserIdentity } from "../util/user-identity.js";

export type DesktopAccountAdmission = SignedInUserIdentity & {
  generation: number;
};

export function isSameDesktopAccountAdmission(
  left: DesktopAccountAdmission | null,
  right: DesktopAccountAdmission | null
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.generation === right.generation &&
    left.userId === right.userId &&
    left.organizationId === right.organizationId
  );
}
