import type { BasicUser } from "./types/user.ts";

export const DEFAULT_HUMAN_ACTOR_COLOR_TOKEN = "var(--muted-foreground)";

export function buildUserColor(user: BasicUser | null): string | null {
  if (!user) {
    return null;
  }
  const source = user.id || user.email;
  let hash = 0;
  for (const char of source) {
    hash = (hash * 31 + char.charCodeAt(0)) % 360;
  }
  return `hsl(${hash} 65% 45%)`;
}
