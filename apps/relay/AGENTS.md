# Relay App Guidelines

## Docker
`apps/relay/Dockerfile` takes its workspace closure from `turbo prune relay --docker`; its COPY, path-filter, and image-validation contract is `scripts/deploy/AGENTS.md` -> "Dockerized apps".

## Delivery Semantics
- When a shared dispatch or delivery helper normalizes results from multiple transports, preserve explicit not-delivered/no-subscriber outcomes in every transport branch. Do not report success just because the local publish call completed; add focused coverage for the fallback transport branch as well as the configured remote transport branch.

## Testing
- Relay tests that register mock sockets or workers must clean them up through the production disconnect/reset path in `afterEach` so worker maps and heartbeat/degraded timers do not leak between tests.
