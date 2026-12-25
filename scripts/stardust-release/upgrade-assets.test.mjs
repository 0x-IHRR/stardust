import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { downloadBaseInstaller, verifyAsset } from "./upgrade-assets.mjs";

test("only accepts an installer matching the published digest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "stardust-digest-test-"));
  try {
    const payload = "synthetic installer";
    const file = join(directory, "setup.exe");
    await writeFile(file, payload);
    await verifyAsset(file, createHash("sha256").update(payload).digest("hex"));
    await assert.rejects(verifyAsset(file, "0".repeat(64)), /SHA-256/);
    await assert.rejects(downloadBaseInstaller("linux", directory), /supports/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
