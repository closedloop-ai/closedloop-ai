# Closedloop UX Library

The `prototypes` app hosts the landing page, Style Lab (`/style-lab`) and the hosted Storybook copy (`/storybook`), deployed to <https://prototypes.preview.stage.example>. Contract: [AGENTS.md](./AGENTS.md).

## Run it

```bash
pnpm --filter prototypes dev
```

Then open <http://localhost:3030>. `/storybook` is served only after a turbo build has copied the Storybook static output (`pnpm turbo run build --filter=prototypes`).

## Validate

```bash
pnpm --filter prototypes typecheck && pnpm --filter prototypes test
```
