export const SessionOwnerBasis = {
  SignedInAtImport: "signed_in_at_import",
  SoleAccountClaim: "sole_account_claim",
  GuestWindowClaim: "guest_window_claim",
} as const;
export type SessionOwnerBasis =
  (typeof SessionOwnerBasis)[keyof typeof SessionOwnerBasis];

const sessionOwnerBasisValues = new Set<unknown>(
  Object.values(SessionOwnerBasis)
);

export function isSessionOwnerBasis(
  value: unknown
): value is SessionOwnerBasis {
  return sessionOwnerBasisValues.has(value);
}
