import { NavId } from "../../navigation/route-table";

const WORD_RE = /[a-z]+/g;
const PLURAL_ES_RE = /es$/;
const PLURAL_S_RE = /s$/;

export const LIST_SURFACE_PAGE_NOUNS: readonly string[] = Object.values(
  NavId
).flatMap((id) => [id, singularize(id)]);

export function listSurfacePageNounsNamedIn(
  message: string | null | undefined
): string[] {
  const words = new Set((message ?? "").toLowerCase().match(WORD_RE) ?? []);
  return LIST_SURFACE_PAGE_NOUNS.filter((noun) => words.has(noun));
}

function singularize(id: string): string {
  if (PLURAL_ES_RE.test(id)) {
    return id.replace(PLURAL_ES_RE, "");
  }
  return id.replace(PLURAL_S_RE, "");
}
