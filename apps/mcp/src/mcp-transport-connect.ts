import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { withToolCallEvidence } from "./tool-call-receipts.js";

export async function connectMcpTransportOrCleanup(
  server: McpServer,
  transport: StreamableHTTPServerTransport,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown
): Promise<void> {
  try {
    await connectWithToolCallEvidence(server, transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch (error) {
    try {
      await server.close();
    } catch {}
    throw error;
  }
}

export async function connectWithToolCallEvidence(
  server: McpServer,
  transport: StreamableHTTPServerTransport
): Promise<void> {
  await server.connect(transport);
  withToolCallEvidence(transport);
}
