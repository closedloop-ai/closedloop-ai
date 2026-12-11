import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import {
  McpCapacityRefusalReason,
  refuseMcpSessionForCapacity,
  releaseMcpSessionCapacity,
  reserveMcpSessionCapacity,
} from "./mcp-session-store.js";
import { connectWithToolCallEvidence } from "./mcp-transport-connect.js";

export async function handleMcpStatelessRequest(
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
  createServer: () => Promise<McpServer>
): Promise<void> {
  const reservation = reserveMcpSessionCapacity();
  if (!reservation) {
    refuseMcpSessionForCapacity(
      res,
      req.method,
      McpCapacityRefusalReason.StatelessRebuild
    );
    return;
  }

  try {
    const server = await createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    try {
      await connectWithToolCallEvidence(server, transport);
      await transport.handleRequest(req, res, parsedBody);
    } finally {
      await server.close();
    }
  } finally {
    releaseMcpSessionCapacity(reservation);
  }
}
