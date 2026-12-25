import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { authenticateRawRouteWithScope } from "../http.ts";
import { listMcpServers } from "./McpServerList.ts";

/** The configured MCP servers for the workbench's 工具连接 page (names and targets only). */
export const layer = HttpRouter.add(
  "GET",
  "/api/mcp-servers",
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
    const servers = yield* Effect.promise(() => listMcpServers(NodeOS.homedir()));
    return HttpServerResponse.jsonUnsafe({ servers }, { headers: { "cache-control": "no-store" } });
  }).pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: () => Effect.succeed(HttpServerResponse.empty({ status: 401 })),
      EnvironmentScopeRequiredError: () =>
        Effect.succeed(HttpServerResponse.empty({ status: 403 })),
    }),
    Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 })),
  ),
);
