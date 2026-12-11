import {
  type GitPublication,
  publicationCommand,
  publishedFromObject,
  verifiedPublication,
} from "./branch-publication.ts";
import { RecordKind } from "./model.ts";
import { type SegmentEvent, SegmentKind } from "./segment-events.ts";
import { decode, integer, object, str } from "./transcript-fields.ts";

type Member = {
  line: number;
  item: { line: number; turn: number; cwd?: string };
  index: number;
  name: string;
  args: Record<string, unknown>;
};

export type NativePublicationMember = Member & {
  native: {
    callId: string;
    dispatchResult: number;
    continued: boolean;
    exitShown?: true;
    publication?: GitPublication;
    origin?: string;
  };
};

type PublicationMember = Member | NativePublicationMember;
type Dispatch = {
  member: PublicationMember;
  publication: GitPublication;
  poll?: string;
};

export class WrappedPublications {
  private readonly pending = new Map<number, Dispatch | null>();
  private readonly emit: (event: SegmentEvent) => void;

  constructor(emit: (event: SegmentEvent) => void) {
    this.emit = emit;
  }

  observe(member: Member, output: string): void {
    const envelope = object(decode(output));
    const data =
      envelope.status === "fulfilled" ? object(envelope.value) : envelope;
    this.observeEnvelope(member, data);
  }

  claimPoll(member: NativePublicationMember): void {
    const id = integer(member.args.session_id);
    const dispatch = id === undefined ? undefined : this.pending.get(id);
    if (id === undefined || !dispatch) {
      return;
    }
    if (
      member.args.chars !== "" ||
      dispatch.poll ||
      dispatch.member.item.turn !== member.item.turn
    ) {
      this.pending.set(id, null);
    } else {
      dispatch.poll = member.native.callId;
    }
  }

  observeNative(
    member: NativePublicationMember,
    data: Record<string, unknown>
  ): void {
    this.observeEnvelope(member, data);
  }

  clear(): void {
    this.pending.clear();
  }

  private observeEnvelope(
    member: PublicationMember,
    data: Record<string, unknown>
  ): void {
    const live = integer(data.session_id);
    if (member.name === "exec_command") {
      const dispatch = this.dispatch(member);
      if (dispatch && live === undefined) {
        this.settle(dispatch, member.line, data);
      } else if (
        live !== undefined &&
        (dispatch || "native" in member || this.pending.has(live))
      ) {
        this.pending.set(
          live,
          this.pending.has(live) ? null : (dispatch ?? null)
        );
      }
    } else if (member.name === "write_stdin" && member.args.chars === "") {
      this.poll(member, data, live);
    }
  }

  private dispatch(member: PublicationMember): Dispatch | undefined {
    const command = str(member.args.cmd);
    const cwd = str(member.args.workdir) ?? member.item.cwd;
    const publication =
      "native" in member
        ? member.native.publication
        : command && publicationCommand(command, cwd);
    if (publication) {
      return { member, publication };
    }
  }

  private poll(
    member: PublicationMember,
    data: Record<string, unknown>,
    live?: number
  ): void {
    const id = integer(member.args.session_id);
    if (id === undefined) {
      return;
    }
    const dispatch = this.pending.get(id);
    const native = "native" in member ? member.native : undefined;
    if (native) {
      if (dispatch?.poll !== native.callId) {
        return;
      }
      if (dispatch && live === id) {
        dispatch.poll = undefined;
        return;
      }
      this.pending.set(id, null);
    } else if (live === id) {
      return;
    } else {
      this.pending.delete(id);
    }
    if (
      dispatch &&
      live === undefined &&
      dispatch.member.item.turn === member.item.turn
    ) {
      this.settle(dispatch, member.line, data, native?.continued);
    }
  }

  private settle(
    dispatch: Dispatch,
    line: number,
    data: Record<string, unknown>,
    pollContinued = false
  ): void {
    const { member, publication } = dispatch;
    const native = "native" in member ? member.native : undefined;
    const unexited =
      data.unexited === true && (data.exit_code ?? data.exitCode) === undefined;
    if (
      (native &&
        !(native.continued || native.exitShown || pollContinued || unexited)) ||
      ((data.exit_code ?? data.exitCode) !== 0 && !unexited) ||
      data.interrupted ||
      data.success === false
    ) {
      return;
    }
    const callId = native?.callId ?? `${member.item.line}:${member.index}`;
    const record = {
      kind: RecordKind.Result,
      id: callId,
      line,
      data,
      text: str(data.output) ?? "",
    };
    const artifact = verifiedPublication(publication, record, native?.origin);
    if (artifact) {
      this.emit({
        kind: SegmentKind.BranchPublication,
        call: member.item.line,
        callTurn: member.item.turn,
        callId,
        dispatchResult: native?.dispatchResult ?? member.line,
        line,
        cwd: publication.cwd,
        targets: [artifact.id],
        branchRepository: artifact.repo,
        ...(publishedFromObject(publication, record) && {
          publishedObject: true as const,
        }),
        verified: true,
        ...(unexited && { detail: unexitedDetail }),
      });
    }
  }
}

export const unexitedDetail = "unexited_transition";
