import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { isIPv4 } from "node:net";
import { assetFileResponse, authenticateRawRouteWithScope, isLoopbackHostname } from "../http.ts";
import * as ArtifactWall from "./ArtifactWall.ts";
import { artifactVideoMimeType } from "./collection.ts";

const localRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  return (
    Option.exists(request.peerAddress, (peer) => {
      const ip = peer.replace(/^::ffff:/i, "");
      return peer === "::1" || (isIPv4(ip) && ip.startsWith("127."));
    }) &&
    Boolean(request.headers.host) &&
    Option.isSome(url) &&
    isLoopbackHostname(url.value.hostname) &&
    !Object.keys(request.headers).some(
      (key) => key === "forwarded" || key.startsWith("x-forwarded-"),
    )
  );
});
export const routes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/artifact-wall/list",
    Effect.gen(function* () {
      if (!(yield* localRequest)) return HttpServerResponse.empty({ status: 403 });
      yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = Option.getOrThrow(HttpServerRequest.toURL(request));
      const threadId = url.searchParams.get("threadId");
      const scope = url.searchParams.get("scope") ?? "thread";
      if (!threadId || threadId.length > 256 || !["thread", "project"].includes(scope))
        return HttpServerResponse.empty({ status: 400 });
      const wall = yield* ArtifactWall.ArtifactWall;
      const artifacts = yield* wall.list(threadId, scope as "thread" | "project");
      return HttpServerResponse.jsonUnsafe(
        { artifacts },
        { headers: { "cache-control": "no-store" } },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(HttpServerResponse.empty({ status: 401 })),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(HttpServerResponse.empty({ status: 403 })),
      }),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 })),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/api/artifact-wall/file/:id",
    Effect.gen(function* () {
      if (!(yield* localRequest)) return HttpServerResponse.empty({ status: 403 });
      const params = yield* HttpRouter.params;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const wall = yield* ArtifactWall.ArtifactWall;
      const opened = yield* wall.open(params.id ?? "");
      if (!opened) return HttpServerResponse.empty({ status: 403 });
      return yield* assetFileResponse(
        {
          path: opened.artifact.path,
          file: opened.file,
          fileName: opened.artifact.name,
          ...(artifactVideoMimeType(opened.artifact.extension)
            ? { mimeType: artifactVideoMimeType(opened.artifact.extension)! }
            : {}),
        },
        request.headers.range,
      );
    }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 403 }))),
  ),
);
export const layer = routes.pipe(HttpRouter.provideRequest(ArtifactWall.layer));
