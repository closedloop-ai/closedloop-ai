export const ADD_REACTION_LABEL = "Add reaction";

export const REMOVE_ATTACHMENT_LABEL = "Remove attachment";

export const COPY_COMMENT_LINK_LABEL = "Copy link to comment";

export const USER_SELF_LABEL = "you";

export const USER_UNKNOWN_LABEL = "Anonymous";

const REACTORS_NAMED = 5;

export function reactionListDescription(
  names: readonly string[],
  emoji: string
): string {
  const remaining = names.length - REACTORS_NAMED;
  const listed =
    remaining > 1
      ? [...names.slice(0, REACTORS_NAMED), `${remaining} others`]
      : names;
  return `${new Intl.ListFormat("en").format(listed)} reacted with ${emoji}`;
}

export function reactionDescription(emoji: string, count: number): string {
  return `${count} ${count === 1 ? "reaction" : "reactions"}, react with ${emoji}`;
}
