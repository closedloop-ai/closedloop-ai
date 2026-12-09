import { z } from "zod";

export type RouteParams = Readonly<Record<string, string>>;

const routeContextSchema = z.object({ params: z.unknown().optional() });
const routeParamsSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())])
);

export async function readRouteParams(
  routeContext: unknown
): Promise<RouteParams | undefined> {
  const context = routeContextSchema.safeParse(routeContext);
  if (!context.success) {
    return;
  }
  try {
    const params = routeParamsSchema.safeParse(await context.data.params);
    if (!params.success) {
      return;
    }
    return Object.fromEntries(
      Object.entries(params.data).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    );
  } catch {
    return;
  }
}

export function toRouteTemplatePath(
  pathname: string,
  routeParams: RouteParams | undefined
): string {
  if (!routeParams) {
    return pathname;
  }
  const segments = pathname.split("/");
  for (const [value, names] of groupNamesByValue(routeParams)) {
    const positions = segmentPositions(segments, value);
    if (positions.length !== names.length) {
      continue;
    }
    for (const [order, position] of positions.entries()) {
      segments[position] = `:${names[order]}`;
    }
  }
  return segments.join("/");
}

function groupNamesByValue(routeParams: RouteParams): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const [name, value] of Object.entries(routeParams)) {
    if (value.length === 0) {
      continue;
    }
    const names = groups.get(value);
    if (names) {
      names.push(name);
    } else {
      groups.set(value, [name]);
    }
  }
  return groups;
}

function segmentPositions(
  segments: readonly string[],
  value: string
): number[] {
  const positions: number[] = [];
  for (const [index, segment] of segments.entries()) {
    if (decodeSegment(segment) === value) {
      positions.push(index);
    }
  }
  return positions;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
