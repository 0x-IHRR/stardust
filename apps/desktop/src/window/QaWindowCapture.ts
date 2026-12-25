// @effect-diagnostics nodeBuiltinImport:off -- The HTTP listener binds to an owner-only Unix socket, with no TCP endpoint.
import { lstatSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, isAbsolute } from "node:path";
import type { BrowserWindow } from "electron";

export function serveQaWindowCapture(
  window: BrowserWindow,
  socketPath: string,
  reportError: (error: unknown) => void,
): void {
  try {
    const dir = lstatSync(dirname(socketPath));
    if (
      !isAbsolute(socketPath) ||
      !dir.isDirectory() ||
      dir.uid !== process.getuid?.() ||
      (dir.mode & 0o077) !== 0
    ) {
      throw new Error("The QA socket must be in an owner-only directory.");
    }
  } catch (error) {
    reportError(error);
    return;
  }

  let capturing = false;
  const server = createServer(
    { requestTimeout: 5000, headersTimeout: 5000 },
    (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      if (request.method !== "GET" || request.url !== "/capture") {
        response.writeHead(404).end();
        return;
      }
      if (capturing || window.isDestroyed() || window.webContents.isLoadingMainFrame()) {
        response.writeHead(503).end("The QA window is busy.");
        return;
      }

      capturing = true;
      void window.webContents
        .capturePage(undefined, { stayHidden: true })
        .then((image) => {
          if (image.isEmpty()) {
            response.writeHead(503).end("The QA window has no rendered frame.");
            return;
          }
          response.writeHead(200, { "Content-Type": "image/png" }).end(image.toPNG());
        })
        .catch((error: unknown) => {
          reportError(error);
          response.writeHead(500).end("Could not capture the QA window.");
        })
        .finally(() => {
          capturing = false;
        });
    },
  );
  server.on("error", reportError);
  // A filesystem socket inside a private directory is reachable only by the launching account.
  server.listen(socketPath);
  window.once("closed", () => server.close());
}
