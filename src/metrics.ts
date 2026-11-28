import { Matter } from "@matter/main";
import type { ReadResult } from "@matter/main/protocol";
import { Status } from "@matter/main/types";

interface Metric {
  endpointId: number;
  clusterId: number;
  attributeId: number;
  cluster: string;
  attribute: string;
  value: unknown;
}

export interface Snapshot {
  collectedAt: string;
  metrics: readonly Metric[];
}

// Some network and transport management clusters are classified as application clusters.
const administrativeClusters = new Set([
  "ThreadBorderRouterManagement",
  "ThreadNetworkDirectory",
  "WiFiNetworkManagement",
  "PushAvStreamTransport",
  "WebRtcTransportProvider",
  "WebRtcTransportRequestor",
]);

export async function collectMetrics(reports: ReadResult, model = Matter) {
  const metrics: Metric[] = [];
  let receivedValues = false;

  for await (const chunk of reports) {
    for await (const report of chunk) {
      if (report.kind !== "attr-value" && report.kind !== "attr-status") continue;
      if (report.kind === "attr-value") receivedValues = true;

      const { endpointId, clusterId, attributeId } = report.path;
      if (attributeId >= 0xfff8) continue; // Global metadata (feature map, attribute list, etc.)
      const cluster = model.clusters(clusterId);
      const attribute = cluster?.attributes(attributeId);
      if (!cluster || !attribute) continue;
      const isDeviceInfo = cluster.name === "BridgedDeviceBasicInformation" &&
        (attribute.name === "Reachable" || attribute.name === "NodeLabel");
      if (!isDeviceInfo && cluster.name !== "PowerSource" &&
          (cluster.classification !== "application" || administrativeClusters.has(cluster.name))) continue;

      if (report.kind === "attr-status") {
        if (report.status === Status.UnsupportedAccess) continue;
        throw new Error(
          `Matter read failed for ${endpointId}/${cluster.name}/${attribute.name}: ${Status[report.status] ?? report.status}`,
        );
      }
      metrics.push({
        endpointId, clusterId, attributeId, cluster: cluster.name, attribute: attribute.name, value: report.value,
      });
    }
  }

  if (!receivedValues) throw new Error("The hub returned no Matter attribute values.");
  return metrics.sort((a, b) =>
    a.endpointId - b.endpointId || a.clusterId - b.clusterId || a.attributeId - b.attributeId,
  );
}

export function snapshotJson(snapshot: Snapshot) {
  return JSON.stringify(snapshot, function (this: Record<string, unknown>, key, value: unknown) {
    if (typeof value === "bigint") return value.toString();
    // Use the original so that Node Buffers are handled even after Buffer.toJSON().
    if (this[key] instanceof Uint8Array) return Buffer.from(this[key]).toString("hex");
    return value;
  }, 2) + "\n";
}
