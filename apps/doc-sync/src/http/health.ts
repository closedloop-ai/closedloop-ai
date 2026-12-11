import { emptyNotFound } from "@repo/http-service/errors";
import type { NodeBindings } from "@repo/http-service/node-listener";
import { Hono } from "hono";

export const HealthPath = {
  Health: "/health",
} as const;

export function healthRoutes(): Hono<{ Bindings: NodeBindings }> {
  const routes = new Hono<{ Bindings: NodeBindings }>();
  routes.get(HealthPath.Health, (c) => {
    if (c.req.method !== "GET") {
      return emptyNotFound(c);
    }
    return c.json({ ok: true }, HTTP_OK, { "cache-control": "no-store" });
  });
  return routes;
}

const HTTP_OK = 200;
