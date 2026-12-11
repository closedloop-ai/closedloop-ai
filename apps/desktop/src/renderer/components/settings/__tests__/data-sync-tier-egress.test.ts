import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { describe, expect, it } from "vitest";
import { sanitizeSessionForSync } from "../../../../main/agent-sync/agent-session-sync-payload";
import { dataSyncLevelToMetadataContentPolicy } from "../../../../shared/data-sync-level";
import {
  AGENT_METADATA_COLLIDING_STRUCTURAL_KEY,
  BENIGN_SECRET_LOOKALIKE,
  buildEgressProbeSession,
  NESTED_MESSAGES_HOLDER_KEY,
  OMITTED_METADATA_SENTINEL,
  SECRET_IN_AGENT_METADATA,
  SECRET_IN_DEFINITION_CONTENT,
  SECRET_IN_MESSAGE_TEXT,
  SECRET_IN_NESTED_MESSAGE_TEXT,
  SECRET_IN_UNENUMERATED_METADATA,
  UNENUMERATED_METADATA_KEY,
} from "./data-sync-egress-probe";

describe("data-sync level → what may leave inside `metadata`", () => {
  it("withholds prompt-class content at every level below full", () => {
    for (const level of [DataSyncLevel.Metadata, DataSyncLevel.Redacted]) {
      const onTheWire = wireText(level);
      expect(
        onTheWire.includes("clsentinel-user-prompt"),
        `${level} shipped user turn text from metadata.messages[].text`
      ).toBe(false);
      expect(
        onTheWire.includes("clsentinel-assistant-completion"),
        `${level} shipped assistant turn text from metadata.messages[].text`
      ).toBe(false);
      expect(
        onTheWire.includes("clsentinel-plan-prose"),
        `${level} shipped plan prose from metadata.plans[].content`
      ).toBe(false);
      expect(
        onTheWire.includes("clsentinel-definition-content"),
        `${level} shipped definition file text from metadata.slashCommands[].definitionSnapshot.content`
      ).toBe(false);
      expect(
        onTheWire.includes("clsentinel-agent-metadata"),
        `${level} shipped free text from the agents[].metadata blob`
      ).toBe(false);
    }
  });

  it("closes the metadata key set BY CONSTRUCTION, not by enumeration", () => {
    for (const level of [DataSyncLevel.Metadata, DataSyncLevel.Redacted]) {
      expect(
        wireText(level).includes("clsentinel-unenumerated-metadata"),
        `${level} shipped a string under \`${UNENUMERATED_METADATA_KEY}\` — a key nothing declares structural, so the sanitizer is retaining unknown keys again and the channel set is open`
      ).toBe(false);
    }
  });

  it("denies an undeclared shape that reuses an allow-listed key name", () => {
    for (const level of [DataSyncLevel.Metadata, DataSyncLevel.Redacted]) {
      const holder = JSON.stringify(
        metadataOf(level)[NESTED_MESSAGES_HOLDER_KEY] ?? null
      );
      expect(
        holder.includes("clsentinel-nested-message"),
        `${level} shipped nested turn text under \`${NESTED_MESSAGES_HOLDER_KEY}\``
      ).toBe(false);
      expect(
        holder.includes("user"),
        `${level} shipped \`role\` under \`${NESTED_MESSAGES_HOLDER_KEY}\` — an undeclared shape inherited \`messages.role\`, so the allow-list is matching the leaf key again`
      ).toBe(false);
    }
  });

  it("denies an agents[].metadata key that collides with a session structural path", () => {
    for (const level of [DataSyncLevel.Metadata, DataSyncLevel.Redacted]) {
      expect(
        agentMetadataText(level).includes("clsentinel-agent-path-collision"),
        `${level} shipped a string from \`agents[].metadata.${AGENT_METADATA_COLLIDING_STRUCTURAL_KEY}\` — the agent blob is being judged against the SESSION path set, so an agent can borrow any session slot's permission by reusing its root key`
      ).toBe(false);
    }
  });

  it("keeps the session-shape metadata the tier does advertise", () => {
    const wire = JSON.parse(
      JSON.stringify(
        sanitizeSessionForSync(
          buildEgressProbeSession(),
          dataSyncLevelToMetadataContentPolicy(DataSyncLevel.Metadata)
        )
      )
    ) as { metadata: { messages: { role?: string; text?: string }[] } };
    const [firstMessage] = wire.metadata.messages;
    expect(firstMessage.role, "the turn's role is session shape").toBe("user");
    expect(
      Object.hasOwn(firstMessage, "text"),
      "the turn survives on the timeline carrying no text, rather than vanishing from it"
    ).toBe(false);
  });

  it("retains prompt text at full, so the absences above are a policy and not an empty producer", () => {
    const onTheWire = wireText(DataSyncLevel.Full);
    expect(
      onTheWire.includes("clsentinel-user-prompt"),
      "full no longer ships turn text — the probe cannot observe retention, so every `withheld` assertion in this file is vacuous"
    ).toBe(true);
    expect(
      onTheWire.includes("clsentinel-plan-prose"),
      "full no longer ships plan prose — see above"
    ).toBe(true);
    expect(
      onTheWire.includes("clsentinel-unenumerated-metadata"),
      "full no longer ships an unenumerated metadata key — see above"
    ).toBe(true);
    expect(
      onTheWire.includes("clsentinel-agent-metadata"),
      "full no longer ships the agents[].metadata blob — its withheld/redacted assertions are now about a string nothing emits"
    ).toBe(true);
    expect(
      onTheWire.includes("clsentinel-definition-content"),
      "full no longer ships slash-command definition text — its withheld/redacted assertions are now about a string nothing emits"
    ).toBe(true);
    expect(
      agentMetadataText(DataSyncLevel.Full).includes(
        "clsentinel-agent-path-collision"
      ),
      "full no longer ships the colliding agents[].metadata key — the namespacing deleted the blob instead of re-scoping it, so the collision assertion is vacuous"
    ).toBe(true);
  });

  it("still drops the omitted key at full, so `retained` is a real discrimination", () => {
    expect(
      wireText(DataSyncLevel.Full).includes(OMITTED_METADATA_SENTINEL),
      "the probe's `tokenSeries` sentinel survived the producer, so this file cannot tell a retained key from a dropped one"
    ).toBe(false);
  });
});

describe("secret redaction across the whole metadata path (ISS-8014)", () => {
  it("redacts a secret under a key nothing in this repo names", () => {
    expect(
      wireText(DataSyncLevel.Full).includes(SECRET_IN_UNENUMERATED_METADATA),
      "a secret-shaped token under an unenumerated metadata key reached the wire — redaction is enumerated per channel again, so the channels nobody listed are unprotected"
    ).toBe(false);
  });

  it("redacts every metadata channel the probe can reach, at the level that retains them", () => {
    const onTheWire = wireText(DataSyncLevel.Full);
    expect(
      onTheWire.includes(SECRET_IN_MESSAGE_TEXT),
      "a secret in metadata.messages[].text reached the wire"
    ).toBe(false);
    expect(
      onTheWire.includes(SECRET_IN_DEFINITION_CONTENT),
      "a secret in metadata.slashCommands[].definitionSnapshot.content reached the wire"
    ).toBe(false);
    expect(
      onTheWire.includes(SECRET_IN_AGENT_METADATA),
      "a secret in the agents[].metadata blob reached the wire"
    ).toBe(false);
    expect(
      onTheWire.includes(SECRET_IN_NESTED_MESSAGE_TEXT),
      "a secret in a NESTED metadata.<undeclared>.messages[].text reached the wire — redaction is depth-dependent again"
    ).toBe(false);
  });

  it("marks what it matched, so a redaction is recognizable rather than a silent hole", () => {
    const wire = JSON.parse(
      JSON.stringify(
        sanitizeSessionForSync(
          buildEgressProbeSession(),
          dataSyncLevelToMetadataContentPolicy(DataSyncLevel.Full)
        )
      )
    ) as { metadata: Record<string, unknown> };
    expect(
      String(wire.metadata[UNENUMERATED_METADATA_KEY]).includes(
        "[REDACTED:sk-ant]"
      ),
      "the unenumerated key's value carries no redaction marker — its secret is absent because the key was dropped or the value blanked, not because the redactor replaced it"
    ).toBe(true);
  });

  it("leaves a benign secret-shaped string byte-identical", () => {
    for (const level of [DataSyncLevel.Full, DataSyncLevel.Metadata]) {
      expect(
        wireText(level).includes(BENIGN_SECRET_LOOKALIKE),
        `${level} mangled a benign secret-shaped string — the redactor is over-matching and is rewriting content the user wrote`
      ).toBe(true);
    }
  });
});

function wireText(level: DataSyncLevel): string {
  return JSON.stringify(
    sanitizeSessionForSync(
      buildEgressProbeSession(),
      dataSyncLevelToMetadataContentPolicy(level)
    )
  );
}

function agentMetadataText(level: DataSyncLevel): string {
  return JSON.stringify(
    sanitizeSessionForSync(
      buildEgressProbeSession(),
      dataSyncLevelToMetadataContentPolicy(level)
    ).agents.map((agent) => agent.metadata)
  );
}

function metadataOf(level: DataSyncLevel): Record<string, unknown> {
  return (sanitizeSessionForSync(
    buildEgressProbeSession(),
    dataSyncLevelToMetadataContentPolicy(level)
  ).metadata ?? {}) as Record<string, unknown>;
}
