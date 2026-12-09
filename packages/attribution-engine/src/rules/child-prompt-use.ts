import { EffectVerdict } from "../effects.ts";
import {
  ArtifactKind,
  artifactKey,
  directObjectNames,
} from "../evidence-terms.ts";
import { materialDigest } from "../fingerprints.ts";
import type { Node } from "../graph-model.ts";
import { literalClaudePrompt } from "../handback-transport.ts";
import type { LinkMix, Mix } from "../launch-routing.ts";
import type { CallRecord, ContextRecord } from "../model.ts";
import type {
  MaterialWrite,
  SavedDocumentMaterial,
} from "./saved-document-material.ts";

type Prompt = {
  body: string;
  epoch: number;
  line: number;
  names: readonly string[];
  recordId: string;
};
type AncestorCheck = (from?: string, to?: string) => boolean;
export type PromptMix = { body: string; mix: LinkMix };

export class ChildPromptUse {
  private readonly prompts = new Map<number, Prompt | null>();
  private readonly launches = new Map<number, string>();

  observe(process: number, epoch: number, record: ContextRecord): void {
    if (this.prompts.has(process)) {
      return;
    }
    const names = directObjectNames(record.text);
    const body = names.length ? materialDigest(record.text) : undefined;
    this.prompts.set(
      process,
      body && record.id
        ? { body, epoch, line: record.line, names, recordId: record.id }
        : null
    );
  }

  launch(node: Node, record: CallRecord): void {
    const body = materialDigest(literalClaudePrompt(record));
    if (body) {
      this.launches.set(node.index, body);
    }
  }

  launchDigests(): [number, string][] {
    return [...this.launches];
  }

  replay(node: Node): void {
    this.launches.delete(node.index);
  }

  read(process: number, epoch: number, names: readonly string[]): void {
    const prompt = this.prompts.get(process);
    if (
      prompt?.epoch === epoch &&
      prompt.names.some((name) => names.includes(name))
    ) {
      this.prompts.set(process, null);
    }
  }

  mixes(
    saved: SavedDocumentMaterial,
    writes: readonly MaterialWrite[],
    descendsFrom: AncestorCheck
  ): [number, PromptMix][] {
    return [...this.prompts].flatMap(([process, prompt]) => {
      if (!prompt || saved.disrupted(prompt.epoch, prompt.line)) {
        return [];
      }
      const items = promptRecipients(prompt, saved, writes, descendsFrom);
      return items?.length
        ? [[process, { body: prompt.body, mix: { known: true, items } }]]
        : [];
    });
  }
}

function promptRecipients(
  prompt: Prompt,
  saved: SavedDocumentMaterial,
  writes: readonly MaterialWrite[],
  descendsFrom: AncestorCheck
): Mix | undefined {
  const artifacts = new Map<string, Mix[number]>();
  for (const { epoch, node, parentRecordId, recordId } of writes) {
    if (
      epoch !== prompt.epoch ||
      node.line <= prompt.line ||
      node.effectVerdict === EffectVerdict.Noop ||
      !descendsFrom(parentRecordId, prompt.recordId)
    ) {
      continue;
    }
    const proof = saved.proof(node);
    if (!(proof && node.effect && descendsFrom(proof.recordId, recordId))) {
      return;
    }
    if (
      proof.body === prompt.body &&
      node.effect.kind === ArtifactKind.Document
    ) {
      artifacts.set(artifactKey(node.effect), {
        artifact: node.effect,
        weight: 1,
      });
    } else if (
      prompt.names.some(
        (name) =>
          node.evidence.names.includes(name) ||
          node.committedNames?.includes(name)
      )
    ) {
      return;
    }
  }
  return artifacts.size <= 2 ? [...artifacts.values()] : undefined;
}
