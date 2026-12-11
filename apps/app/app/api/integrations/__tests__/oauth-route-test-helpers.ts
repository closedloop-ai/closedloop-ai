const COOKIE_ATTRIBUTE_SEPARATOR = "; ";

export type SetCookieState = {
  expired: boolean;
  path: string | null;
  value: string;
};

export function readSetCookie(
  response: Response,
  name: string
): SetCookieState | null {
  const entry = setCookieEntries(response).find((candidate) =>
    candidate.startsWith(`${name}=`)
  );
  if (!entry) {
    return null;
  }

  const [pair, ...attributes] = entry.split(COOKIE_ATTRIBUTE_SEPARATOR);
  const value = pair.slice(name.length + 1);
  const maxAge = attributeValue(attributes, "Max-Age");
  const expires = attributeValue(attributes, "Expires");
  const expiresAtMs = expires === null ? Number.NaN : Date.parse(expires);

  return {
    expired: maxAge === "0" || expiresAtMs <= 0,
    path: attributeValue(attributes, "Path"),
    value,
  };
}

function setCookieEntries(response: Response): string[] {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  return headers.getSetCookie?.() ?? [];
}

function attributeValue(attributes: string[], name: string): string | null {
  const prefix = `${name.toLowerCase()}=`;
  const match = attributes.find((attribute) =>
    attribute.toLowerCase().startsWith(prefix)
  );
  return match ? match.slice(prefix.length) : null;
}
