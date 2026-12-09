export type MentionMatchUser = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

export function mentionMatchDisplayName(user: MentionMatchUser): string {
  const name = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim();
  return name || user.email;
}

export function mentionQueryMatchesUser(
  user: MentionMatchUser,
  query: string
): boolean {
  const search = query.trim().toLowerCase();
  if (!search) {
    return true;
  }
  const fullName =
    `${user.firstName ?? ""} ${user.lastName ?? ""}`.toLowerCase();
  return fullName.includes(search) || user.email.toLowerCase().includes(search);
}

export type MentionTokenCandidate = {
  userId: string;
  texts: readonly string[];
};

export type MentionTokenMatch = {
  start: number;
  end: number;
  userIds: string[];
};

export function locateMentionTokens(
  body: string,
  candidates: readonly MentionTokenCandidate[]
): MentionTokenMatch[] {
  const tokens = mentionTokenTexts(candidates);
  const matches: MentionTokenMatch[] = [];
  let index = body.indexOf("@");
  while (index !== -1 && tokens.length > 0) {
    const match = WORD_CHAR_PATTERN.test(body[index - 1] ?? "")
      ? undefined
      : tokens.find((token) => tokenMatchesAt(body, index, token.text));
    if (match) {
      const end = index + 1 + match.text.length;
      matches.push({ start: index, end, userIds: [...match.userIds] });
      index = body.indexOf("@", end);
    } else {
      index = body.indexOf("@", index + 1);
    }
  }
  return matches;
}

export const WORD_CHAR_PATTERN = /[\p{L}\p{N}_]/u;

function mentionTokenTexts(
  candidates: readonly MentionTokenCandidate[]
): { text: string; userIds: string[] }[] {
  const tokens = new Map<string, string[]>();
  for (const { userId, texts } of candidates) {
    for (const text of texts) {
      if (!text) {
        continue;
      }
      const userIds = tokens.get(text);
      if (!userIds) {
        tokens.set(text, [userId]);
      } else if (!userIds.includes(userId)) {
        userIds.push(userId);
      }
    }
  }
  return [...tokens]
    .map(([text, userIds]) => ({ text, userIds }))
    .sort(
      (a, b) => b.text.length - a.text.length || a.text.localeCompare(b.text)
    );
}

function tokenMatchesAt(body: string, at: number, token: string): boolean {
  return (
    body.startsWith(token, at + 1) &&
    !WORD_CHAR_PATTERN.test(body[at + 1 + token.length] ?? "")
  );
}
