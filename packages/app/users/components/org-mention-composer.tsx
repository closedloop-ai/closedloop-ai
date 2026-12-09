"use client";

import { type ComponentProps, useState } from "react";
import type {
  CommentsPaneComposerRenderProps,
  CommentsPaneRenderComposer,
} from "../../shared/components/comments/comments-pane-composer";
import { MentionComposer } from "../../shared/components/mention-composer";
import { useOrganizationUsers } from "../hooks/use-users";

type OrgMentionComposerProps = Omit<
  ComponentProps<typeof MentionComposer>,
  "members"
>;

export function OrgMentionComposer(props: OrgMentionComposerProps) {
  const { data: members } = useOrganizationUsers();
  return <MentionComposer {...props} members={members} />;
}

export const renderOrgMentionPaneComposer: CommentsPaneRenderComposer = (
  props
) => <OrgMentionPaneComposer {...props} />;

function OrgMentionPaneComposer({
  afterField,
  ariaLabel,
  disabled,
  helperText,
  initialMentions,
  initialMentionRanges,
  isPending,
  leadingActions,
  minHeightClassName,
  onCancel,
  onSubmit,
  onValueChange,
  placeholder,
  submitLabel,
  value,
}: CommentsPaneComposerRenderProps) {
  const { data: members } = useOrganizationUsers();
  const [seed] = useState(initialMentions);
  const mentioned = members?.filter((member) => seed?.includes(member.id));
  return (
    <MentionComposer
      afterField={afterField}
      ariaLabel={ariaLabel}
      disabled={disabled}
      helperText={helperText}
      initialMentionRanges={initialMentionRanges}
      initialMentions={mentioned}
      isPending={isPending}
      key={seed?.length && members ? "members" : "pending"}
      leadingActions={leadingActions}
      members={members}
      minHeightClassName={minHeightClassName}
      onCancel={onCancel}
      onSubmit={onSubmit}
      onValueChange={onValueChange}
      placeholder={placeholder}
      submitLabel={submitLabel}
      value={value}
    />
  );
}
