import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Snapshot } from "./metrics.js";
import { pushMetrics, pushOptions } from "./victoria.js";

test("validates push options and reads credentials without exposing malformed JSON", async () => {
  const url = ["--url", "https://metrics.example/api/v1/import"];
  await assert.rejects(pushOptions([]), /requires --url/);
  await assert.rejects(pushOptions(["--url", "file:///tmp/metrics"]), /HTTP\(S\)/);
  await assert.rejects(pushOptions([...url, "--user", "ikea"]), /Specify both/);
  await assert.rejects(
    pushOptions([...url, "--user", "ikea", "--password", "test", "--credentials", "creds.json"]),
    /not both/,
  );

  const dir = await mkdtemp(join(tmpdir(), "ikea-credentials-test-"));
  try {
    const path = join(dir, "credentials.json");
    const args = [...url, "--credentials", path];
    await writeFile(path, '{"user":"ikea","password":"test:secret"}');
    assert.equal((await pushOptions(args)).authorization, "Basic aWtlYTp0ZXN0OnNlY3JldA==");
    await writeFile(path, '{"password":"sensitive');
    await assert.rejects(pushOptions(args), /^Error: The credentials file must contain a JSON object/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("POSTs eligible Matter readings as newline-delimited VictoriaMetrics samples", async () => {
  const snapshot: Snapshot = {
    collectedAt: "2026-11-28T20:41:02.932Z",
    metrics: [
      { endpointId: 38, clusterId: 6, attributeId: 0, cluster: "OnOff", attribute: "OnOff", value: false },
      { endpointId: 38, clusterId: 57, attributeId: 17, cluster: "BridgedDeviceBasicInformation", attribute: "Reachable", value: true },
      { endpointId: 38, clusterId: 8, attributeId: 0, cluster: "LevelControl", attribute: "CurrentLevel", value: 64 },
      { endpointId: 38, clusterId: 8, attributeId: 15, cluster: "LevelControl", attribute: "Options", value: { executeIfOff: false } },
      { endpointId: 38, clusterId: 8, attributeId: 17, cluster: "LevelControl", attribute: "OnLevel", value: null },
      { endpointId: 38, clusterId: 57, attributeId: 5, cluster: "BridgedDeviceBasicInformation", attribute: "NodeLabel", value: "Example light" },
    ],
  };
  const requests: { method?: string; url?: string; auth?: string; type?: string; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request.setEncoding("utf8")) body += chunk;
    requests.push({
      method: request.method,
      url: request.url,
      auth: request.headers.authorization,
      type: request.headers["content-type"],
      body,
    });
    if (request.url === "/denied") response.writeHead(401);
    else if (request.url === "/redirect") response.writeHead(302, { Location: "/api/v1/import" });
    else response.writeHead(204);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const url = ["--url", `${base}/api/v1/import`];
    const count = await pushMetrics(snapshot, await pushOptions(url));
    const { body, ...request } = requests[0];
    assert.deepEqual(request, { method: "POST", url: "/api/v1/import", auth: undefined, type: "application/json" });
    assert.equal(count, 3);
    assert.ok(body.endsWith("\n"));
    const lines = body.trimEnd().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.length, count);
    assert.deepEqual(lines[0], {
      metric: { __name__: "ikea_matter_on_off_on_off", endpoint_id: "38", cluster_id: "6", attribute_id: "0" },
      values: [0],
      timestamps: [Date.parse(snapshot.collectedAt)],
    });
    assert.equal(lines[1].values[0], 1);
    assert.equal(lines[2].values[0], 64);

    const auth = ["--user", "ikea", "--password", "secret"];
    await pushMetrics(snapshot, await pushOptions([...url, ...auth]));
    assert.equal(requests[1].auth, "Basic aWtlYTpzZWNyZXQ=");
    await assert.rejects(pushMetrics(snapshot, await pushOptions(["--url", `${base}/denied`])), /HTTP 401/);
    await assert.rejects(
      pushMetrics(snapshot, await pushOptions(["--url", `${base}/redirect`, ...auth])),
      /HTTP 302/,
    );
    await assert.rejects(
      pushMetrics({ ...snapshot, metrics: [] }, await pushOptions(url)),
      /no numeric or boolean samples/,
    );
    assert.equal(requests.length, 4);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
