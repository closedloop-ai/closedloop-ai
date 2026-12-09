# apps/prototypes — Closedloop UX Library host (:3030)

Deploys to <https://prototypes.preview.stage.example>. It serves exactly three things (ISS-14038):

- `/` — the landing page, linking to Style Lab and Storybook.
- `/style-lab` — Style Lab (`app/style-lab/`, the `app/style-browser-*` modules, `scripts/*style-lab*`, `scripts/generate-style-lab-tokens.mjs`).
- `/storybook` — the hosted Storybook copy published by `scripts/copy-hosted-storybook.mjs`.

UI changes here follow the Pascoe Protocol: `.claude/design/pascoe-protocol.md`.

Prototypes are out of the delivery process (ISS-14038): there are no prototype routes, and none are added here. Features are built in production backed by Storybook components, composites and surfaces.

## No production data

No database, auth, API, or server-only imports; the Biome `noRestrictedImports` boundary rejects them. `tsconfig.json` resolves only `@repo/design-system`.

## Deployment

Vercel builds this project only for `green`, `production` and `vibe/**` (`vercel.json` `git.deploymentEnabled`, mirrored in `scripts/skip-ci.js`, the ignore command, which also skips a push that changes nothing either artifact is built from).

## No dead code

Unused exports read as intent. No throwaway constants or crash-test scaffolding; keep scratch state module-local.
