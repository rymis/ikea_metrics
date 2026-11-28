import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { Snapshot } from "./metrics.js";

interface PushOptions {
  url: URL;
  authorization?: string;
}

function basicAuth(user: unknown, password: unknown) {
  if (typeof user !== "string" || !user || user.includes(":") || typeof password !== "string" ||
      /[\x00-\x1f\x7f]/.test(user + password)) {
    throw new Error("Basic authentication requires a valid username and password.");
  }
  return `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
}

export async function pushOptions(args: string[]): Promise<PushOptions> {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      user: { type: "string" },
      password: { type: "string" },
      credentials: { type: "string" },
    },
  });
  if (!values.url) throw new Error("push requires --url.");
  const url = URL.parse(values.url);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("--url must be an HTTP(S) endpoint without embedded credentials.");
  }

  const { user, password, credentials } = values;
  if (credentials !== undefined) {
    if (user !== undefined || password !== undefined) {
      throw new Error("Use either --credentials or --user and --password, not both.");
    }
    const json = await readFile(credentials, "utf8");
    let file: { user?: unknown; username?: unknown; password?: unknown };
    try {
      file = JSON.parse(json);
      if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error();
    } catch {
      throw new Error("The credentials file must contain a JSON object with user and password fields.");
    }
    return { url, authorization: basicAuth(file.user ?? file.username, file.password) };
  }
  if (user === undefined && password === undefined) return { url };
  if (user === undefined || password === undefined) {
    throw new Error("Specify both --user and --password for Basic authentication.");
  }
  return { url, authorization: basicAuth(user, password) };
}

function metricName(name: string) {
  return name.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-z0-9_]+/gi, "_")
    .toLowerCase();
}

export async function pushMetrics(snapshot: Snapshot, options: PushOptions) {
  const timestamp = Date.parse(snapshot.collectedAt);
  if (!Number.isFinite(timestamp)) throw new Error("The snapshot timestamp is invalid.");

  const lines: string[] = [];
  for (const { endpointId, clusterId, attributeId, cluster, attribute, value } of snapshot.metrics) {
    const sample = typeof value === "number" ? value
      : typeof value === "boolean" || typeof value === "bigint" ? Number(value)
      : NaN;
    if (!Number.isFinite(sample)) continue;
    if (attribute !== "MeasuredValue") continue;
    lines.push(`${metricName(cluster)},endpoint=${endpointId} value=${value}`);
  }
  if (!lines.length) throw new Error("The hub returned no numeric or boolean samples to push.");

  const headers = new Headers({ "Content-Type": "application/json" });
  if (options.authorization !== undefined) headers.set("Authorization", options.authorization || "");
  const response = await fetch(options.url, {
    method: "POST",
    headers,
    body: lines.join("\n") + "\n",
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`VictoriaMetrics rejected the import (HTTP ${response.status}).`);
  return lines.length;
}
