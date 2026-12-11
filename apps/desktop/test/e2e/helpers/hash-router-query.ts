export function hashQuery(url: string): URLSearchParams {
  const hash = new URL(url).hash;
  const queryStart = hash.indexOf("?");
  return new URLSearchParams(
    queryStart === -1 ? "" : hash.slice(queryStart + 1)
  );
}
