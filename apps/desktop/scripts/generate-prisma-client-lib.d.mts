/**
 * Type declarations for `generate-prisma-client-lib.mjs` (ISS-5303 — tooling
 * coverage reach). The lib is plain ESM JavaScript, so this sidecar is what lets
 * the typechecked `test/` project consume it without `allowJs`. Keep the
 * signatures in step with the `@ts-check` JSDoc on the implementation.
 */

export declare const GENERATED_CLIENT_OUTPUTS: readonly string[];

export declare function inputFingerprint(
  filePaths: readonly string[],
  repoRoot: string
): string;

export declare function isGeneratedClientFresh(io: {
  fingerprintFile: string;
  generatedDir: string;
  requiredOutputs: readonly string[];
  fingerprintValue: string;
}): boolean;
