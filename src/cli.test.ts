import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./cli.js", import.meta.url));

test("export without pairing fails and leaves stdout empty", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "ikea-client-test-"));
  try {
    const result = spawnSync(process.execPath, [cli, "export", "-"], {
      env: { ...process.env, IKEA_CLIENT_STATE_DIR: stateDir },
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /No hub is paired\. Run init first\./);
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});
