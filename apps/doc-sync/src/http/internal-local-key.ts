import {
  InternalOidcVerdict,
  type InternalOidcVerifier,
  rejectionReasonOf,
} from "@repo/http-service/internal-oidc";
import {
  LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
  type RealtimeTokenPublicKeys,
  verifyRs256TokenByKid,
} from "@repo/realtime-contract/token";

export function createLocalInternalVerifier(
  publicKeys: RealtimeTokenPublicKeys,
  audience: string
): InternalOidcVerifier {
  return async (token) => {
    try {
      const { iat = 0, exp = Number.POSITIVE_INFINITY } =
        await verifyRs256TokenByKid(token, publicKeys, {
          audience,
          requiredClaims: ["iat", "exp"],
          maxTokenAge: LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
          clockTolerance: LOCAL_INTERNAL_TOKEN_CLOCK_TOLERANCE_SECONDS,
        });
      return exp - iat > LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS
        ? { verdict: InternalOidcVerdict.Rejected, reason: EXP_CLAIM }
        : { verdict: InternalOidcVerdict.Verified };
    } catch (error) {
      return {
        verdict: InternalOidcVerdict.Rejected,
        reason: rejectionReasonOf(error),
      };
    }
  };
}

const EXP_CLAIM = "exp";

export const LOCAL_INTERNAL_TOKEN_CLOCK_TOLERANCE_SECONDS = 5;
