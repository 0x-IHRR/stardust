// @effect-diagnostics nodeBuiltinImport:off
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const repoRoot = NodePath.join(import.meta.dirname, "../..");
const desktopRequire = NodeModule.createRequire(
  NodePath.join(repoRoot, "apps/desktop/package.json"),
);
const builderRequire = NodeModule.createRequire(desktopRequire.resolve("electron-builder"));
const builderLibRequire = NodeModule.createRequire(builderRequire.resolve("app-builder-lib"));
const { flipFuses, FuseV1Options, FuseVersion, getCurrentFuseWire } =
  builderLibRequire("@electron/fuses");
const inspectorFuse = FuseV1Options.EnableNodeCliInspectArguments;
const disabledFuse = "0".charCodeAt(0);
const enabledFuse = "1".charCodeAt(0);

export async function preparePlaywrightCopy(executable: string, directory: string) {
  const windows = process.platform === "win32";
  const original = windows
    ? NodePath.dirname(executable)
    : NodePath.resolve(executable, "../../..");
  const relativeExe = NodePath.relative(original, executable);
  const originalFuseTarget = windows ? executable : original;
  const originalWire = await getCurrentFuseWire(originalFuseTarget);
  NodeAssert.equal(
    originalWire[inspectorFuse],
    disabledFuse,
    "The release app must disable the Node inspector fuse.",
  );

  // Playwright's Electron driver needs the Node inspector even for app launch. Keep the
  // ZIP and installed app unmodified and instrument only a disposable CI application copy.
  const copy = NodePath.join(directory, NodePath.basename(original));
  const copiedExecutable = NodePath.join(copy, relativeExe);
  if (windows) {
    NodeFS.cpSync(original, copy, { recursive: true, force: false, errorOnExist: true });
  } else {
    NodeChildProcess.execFileSync("/usr/bin/ditto", [original, copy]);
  }
  const copyFuseTarget = windows ? copiedExecutable : copy;
  await flipFuses(copyFuseTarget, {
    version: FuseVersion.V1,
    [inspectorFuse]: true,
    resetAdHocDarwinSignature: !windows,
  });
  NodeAssert.deepEqual(await getCurrentFuseWire(copyFuseTarget), {
    ...originalWire,
    [inspectorFuse]: enabledFuse,
  });
  if (!windows) {
    NodeChildProcess.execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", copy]);
  }
  NodeAssert.deepEqual(await getCurrentFuseWire(originalFuseTarget), originalWire);
  console.log("Release inspector fuse verified off. Prepared disposable Playwright copy.");
  return copiedExecutable;
}
