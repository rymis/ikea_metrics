import { ControllerBehavior, Environment, LogLevel, Logger, ServerNode } from "@matter/main";
import { Read, type ClientRead } from "@matter/main/protocol";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { collectMetrics } from "./metrics.js";

async function openController() {
  const stateDir = resolve(
    process.env.IKEA_CLIENT_STATE_DIR || join(homedir(), ".local", "state", "ikea-client"),
  );
  await mkdir(stateDir, { recursive: true, mode: 0o700 });

  const log = Logger.destinations.default;
  log.level = LogLevel.WARN;
  log.write = (message) => console.error(message);

  const environment = Environment.default;
  environment.vars.set("storage.path", stateDir);
  environment.vars.set("storage.clear", false);

  return ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior), {
    id: "ikea-client",
    environment,
    controller: { adminFabricLabel: "IKEA Metrics", ble: false },
    commissioning: { enabled: false },
    network: { port: 0, ble: false },
  });
}

export async function initHub(readPairingCode: () => Promise<string>) {
  const controller = await openController();
  try {
    if (controller.peers.commissioned.length !== 0) {
      throw new Error("A hub is already paired in this state directory.");
    }
    const pairingCode = await readPairingCode();
    await controller.peers.commission({ pairingCode, autoSubscribe: false });
  } finally {
    await controller.close();
  }
}

export async function exportHub() {
  const controller = await openController();
  try {
    const [hub, other] = controller.peers.commissioned;
    if (!hub) throw new Error("No hub is paired. Run init first.");
    if (other) throw new Error("This state directory contains more than one paired hub.");

    await controller.start();
    const request: ClientRead = {
      ...Read({ attributes: [{}] }),
      // Even if we know a cluster's version from previous reads, request its values.
      includeKnownVersions: true,
    };
    const metrics = await collectMetrics(hub.interaction.read(request), hub.matter);
    return { collectedAt: new Date().toISOString(), metrics };
  } finally {
    await controller.close();
  }
}
