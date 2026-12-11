# Attribution engine

This package contains the M13 source and synthetic tests from `37a9d6029c` on `fable/attribution-ledger`. Daveth approved that revision for the initial Desktop rollout on December 5 at approximately 4:58 PM CST. Production selects M13 at build time. Variant tests substitute a scope through Vitest module mocks.

Desktop's worker supplies the authorized transcript parts for one paying session and the locally retained publication evidence of the active account. The engine returns measured requests and recipient assignments, plus separate local observations used for later replay. The engine's V1 adapter uses the shared API allowlist and serves both Desktop and standalone emission. The numeric model version identifies the release. A later implementation keeps the input contract and increments the release version.

The standalone Node CLI uses the same capture and attribution code for private offline inspection. Its `run` report is separate from the V1 transport artifact emitted by `emit-v1`. Use `pnpm --filter @repo/attribution-engine test` to run the synthetic regressions.
