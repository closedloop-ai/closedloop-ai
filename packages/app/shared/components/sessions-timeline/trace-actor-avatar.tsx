import type { TurnActor } from "@repo/api/src/types/agent-session";
import { getInitials } from "@repo/app/shared/lib/user-utils";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@repo/design-system/components/ui/avatar";
import { UNATTRIBUTED_ACTOR_LABEL } from "../../lib/sessions-timeline/timeline-actor-domain";

type TraceActorAvatarProps = {
  actor: TurnActor;
  imageUrl?: string | null;
};

export function TraceActorAvatar({ actor, imageUrl }: TraceActorAvatarProps) {
  const name =
    actor.name ?? actor.human ?? actor.harness ?? UNATTRIBUTED_ACTOR_LABEL;

  return (
    <Avatar aria-label={name} className="size-6" role="img" title={name}>
      <AvatarImage alt="" src={imageUrl || undefined} />
      <AvatarFallback className="text-[0.625rem]">
        {getInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
