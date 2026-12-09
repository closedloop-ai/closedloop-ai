# @closedloop-ai/session-mesh

`closedloop-mesh` sends and reads Session Mesh messages from a terminal. It talks to the ClosedLoop Desktop running on the same machine, so Desktop must be open and signed in.

Install it from GitHub Packages. You need a GitHub token with `read:packages`:

```sh
npm install -g @closedloop-ai/session-mesh --registry=https://npm.pkg.github.com
```

Or install the tarball attached to a `session-mesh-cli-v<version>` release:

```sh
gh release download session-mesh-cli-v<version> --repo closedloop-ai/closedloop-ai --pattern '*.tgz'
npm install -g ./closedloop-ai-session-mesh-<version>.tgz
```

From a terminal with no agent session, commands run as you. Your messages go only to the Mesh IDs you name with `--to`, and replies to you arrive in `inbox`.

```sh
closedloop-mesh list
closedloop-mesh inbox
closedloop-mesh read <messageId>
closedloop-mesh send --kind request --summary <text> --to <meshId>
closedloop-mesh reply <messageId> --to <meshId> --summary <text>
```

Run `closedloop-mesh --help` for every command.

When coordination stops duplicate work, the stopped session records the actual stop and sends the returned incident ID to the completing session:

```sh
closedloop-mesh avoidance-stop <deliveredMessageId> --work-scope <branchOrOwner/repo#PR> --completing-agent <meshId> --evidence <whatStopped>
closedloop-mesh send --kind handoff --to <meshId> --summary <incidentIdAndSharedScope>
```

The completing session publishes its actual completion outcome, then records it:

```sh
closedloop-mesh avoidance-complete <incidentId> --outcome <completionMessageId> --evidence <whatCompleted>
```

Desktop supplies session identity; cloud session uploads may arrive later. The estimate uses only proven shared-work usage between the stop and completion. Unrelated work and unresolved allocation pools are excluded; missing usage or pricing stays unknown. `--conflicts-prevented` is an optional evidence-supported estimate, distinct from observed PR target-conflict episodes or failed pipelines.
