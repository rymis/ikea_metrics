import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadResult } from "@matter/main/protocol";
import { AttributeId, ClusterId, EndpointNumber, Status, TlvAny } from "@matter/main/types";
import { collectMetrics, snapshotJson } from "./metrics.js";

function attribute(endpoint: number, cluster: number, id: number, value: unknown): ReadResult.AttributeValue {
  return {
    kind: "attr-value",
    path: { endpointId: EndpointNumber(endpoint), clusterId: ClusterId(cluster), attributeId: AttributeId(id) },
    value,
    version: 1,
    tlv: TlvAny,
  };
}

async function* chunks(...reports: ReadResult.Report[]): ReadResult {
  yield reports.slice(0, 2);
  yield (async function* () { yield* reports.slice(2); })();
}

test("exports known values across endpoints without global or administrative attributes", async () => {
  const result = await collectMetrics(chunks(
    attribute(7, 1026, 0, 2150),
    attribute(0, 31, 0, []), // Access Control
    attribute(2, 6, 0, false),
    attribute(7, 1026, 0xfffc, {}), // Global feature map
    attribute(7, 47, 0, 1), // Power Source
    attribute(7, 1026, 1, null),
    attribute(7, 1105, 0, "network"), // Wi-Fi Network Management
  ));
  assert.deepEqual(result.map(({ endpointId, cluster, attribute, value }) => [endpointId, cluster, attribute, value]), [
    [2, "OnOff", "OnOff", false],
    [7, "PowerSource", "Status", 1],
    [7, "TemperatureMeasurement", "MeasuredValue", 2150],
    [7, "TemperatureMeasurement", "MinMeasuredValue", null],
  ]);
});

test("keeps nested big integers and byte strings JSON-safe", () => {
  const value = { energy: 9007199254740993n, bytes: new Uint8Array([0, 255]), buffer: Buffer.from([16]) };
  const json = snapshotJson({
    collectedAt: "2026-11-23T12:00:00.000Z",
    metrics: [{ endpointId: 1, clusterId: 145, attributeId: 1, cluster: "Example", attribute: "Reading", value }],
  });
  assert.ok(json.endsWith("\n"));
  assert.deepEqual(JSON.parse(json).metrics[0].value, { energy: "9007199254740993", bytes: "00ff", buffer: "10" });
});

test("rejects failed reads and responses with no values", async () => {
  const { path } = attribute(7, 1026, 0, 2150);
  await assert.rejects(
    collectMetrics(chunks({ kind: "attr-status", path, status: Status.Failure })),
    /7\/TemperatureMeasurement\/MeasuredValue: Failure/,
  );
  await assert.rejects(collectMetrics(chunks()), /no Matter attribute values/);
});
