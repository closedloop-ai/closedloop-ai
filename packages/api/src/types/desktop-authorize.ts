import { z } from "zod";

export type DesktopAuthorizeMintRequest = {
  webAppOrigin: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  redirectUri: string;
};

export const desktopAuthorizeMintResultSchema = z.object({
  code: z.string().min(1),
  expiresAt: z.string().min(1),
});

export type DesktopAuthorizeMintResult = z.infer<
  typeof desktopAuthorizeMintResultSchema
>;
