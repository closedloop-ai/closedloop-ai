import { resolve, sep } from "node:path";
import { ArtifactKind } from "./evidence-terms.ts";
import { type Node, Operation } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { type Decision, Reason, recipientKey } from "./recipient.ts";
import { object, str } from "./transcript-fields.ts";

type Share = { node?: Node };

export function implementationCall(node: Node | undefined): node is Node {
  const cwd = node?.cwd;
  return Boolean(
    node &&
      !node.failed &&
      (node.checkRun ||
        (node.operation === Operation.Edit &&
          cwd &&
          (node.editedPaths ?? []).some((raw) => {
            const path = resolve(cwd, raw);
            return path.startsWith(cwd + sep) && !path.endsWith(".md");
          })))
  );
}

export function implementationHandles(
  command: string | undefined,
  args: Record<string, unknown>
): Pick<Node, "checkRun" | "editedPaths"> {
  if (!receiptFeatures.implementationFirst) {
    return {};
  }
  const edited = [
    args.file_path,
    args.filePath,
    args.path,
    ...Object.keys(object(args.changes)),
  ].flatMap((value) => str(value) ?? []);
  return {
    ...(command && checkCommand.test(command) && { checkRun: true }),
    ...(edited.length && { editedPaths: edited }),
  };
}

export function implementationBranch(
  calls: readonly Node[],
  pay: (call: Node) => Decision[] | undefined
): Decision | undefined {
  let branch: Decision | undefined;
  for (const call of calls) {
    const paid = pay(call);
    const only = paid?.length === 1 ? paid[0] : undefined;
    if (
      only?.recipient.kind !== ArtifactKind.Branch ||
      (branch &&
        recipientKey(branch.recipient) !== recipientKey(only.recipient))
    ) {
      return;
    }
    branch ??= only;
  }
  return branch;
}

export function branchOverTrace(
  decisions: readonly Decision[],
  branch: Decision | undefined
): Decision[] {
  if (!branch) {
    return [...decisions];
  }
  return decisions.map((decision) =>
    decision.reason === Reason.TracedUse &&
    (decision.recipient.kind === ArtifactKind.Issue ||
      decision.recipient.kind === ArtifactKind.Document)
      ? { ...branch, weight: decision.weight }
      : decision
  );
}

export function implementationFirst(
  shares: readonly Share[],
  pay: (call: Node) => Decision[] | undefined
): (decisions: Decision[]) => Decision[] {
  const calls = receiptFeatures.implementationFirst
    ? shares.flatMap(({ node }) => (implementationCall(node) ? [node] : []))
    : [];
  const branch = calls.length ? implementationBranch(calls, pay) : undefined;
  return (decisions) => branchOverTrace(decisions, branch);
}

const checkCommand =
  /(?:^|[\s;&|(])(?:(?:pnpm|npm|yarn|bun)\s+(?:(?:run|exec|dlx|-s|--silent|-r|--recursive|(?:--filter|-F|-C|--dir)(?:=|\s+)\S+)\s+)*(?:test|vitest|jest|build|lint|typecheck|type-check|check-types|tsc|biome|eslint|verify)|npx\s+(?:vitest|jest|tsc|biome|eslint|playwright)|vitest|jest|pytest|tsc|eslint|biome\s+(?:check|lint|ci)|ruff\s+check|pyright|mypy|go\s+(?:test|build|vet)|cargo\s+(?:test|build|check|clippy)|turbo\s+(?:run\s+)?(?:test|build|lint|typecheck)|(?:make|just)\s+(?:test|build|lint|check))(?=$|[\s:;&|)])/;
