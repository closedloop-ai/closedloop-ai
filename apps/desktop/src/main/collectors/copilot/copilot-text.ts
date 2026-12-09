export function extractText(payload: unknown): string | null {
  if (payload == null) {
    return null;
  }
  if (typeof payload === "string") {
    return payload;
  }
  if (typeof payload !== "object") {
    return null;
  }
  const obj = payload as Record<string, unknown>;
  for (const key of [
    "text",
    "content",
    "markdown",
    "body",
    "value",
    "message",
  ]) {
    const v = obj[key];
    if (typeof v === "string" && v.trim().length > 0) {
      return v;
    }
  }
  if (Array.isArray(obj.content)) {
    const parts = obj.content
      .map((p: unknown) => {
        if (typeof p === "string") {
          return p;
        }
        if (p && typeof p === "object") {
          const po = p as Record<string, unknown>;
          if (typeof po.text === "string") {
            return po.text;
          }
          if (typeof po.content === "string") {
            return po.content;
          }
        }
        return null;
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join("\n");
    }
  }
  return null;
}
