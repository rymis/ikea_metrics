import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { stdout } from "node:process";

const usage = `Usage: ikea-client init
       ikea-client export <file|->
       ikea-client push --url <url> [--user <user> --password <password> | --credentials <file>]`;

async function readPairingCode() {
  if (process.stdin.isTTY) process.stderr.write("Matter manual pairing code: ");
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      const code = line.replace(/[\s-]/g, "");
      if (/^(?:\d{11}|\d{21})$/.test(code)) return code;
      break;
    }
    throw new Error("Provide an 11- or 21-digit Matter manual pairing code.");
  } finally {
    input.close();
  }
}

async function main(args: string[]) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(usage);
  } else if (args.length === 1 && args[0] === "init") {
    const { initHub } = await import("./matter.js");
    await initHub(readPairingCode);
    console.error("Hub paired.");
  } else if (args.length === 2 && args[0] === "export" && args[1]) {
    const [{ exportHub }, { snapshotJson }] = await Promise.all([import("./matter.js"), import("./metrics.js")]);
    const json = snapshotJson(await exportHub());
    if (args[1] === "-") {
      await new Promise<void>((resolve, reject) => {
        stdout.once("error", reject);
        stdout.write(json, (error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    } else {
      await writeFile(args[1], json, { mode: 0o600 });
    }
  } else if (args[0] === "push") {
    const { pushOptions, pushMetrics } = await import("./victoria.js");
    const options = await pushOptions(args.slice(1));
    const { exportHub } = await import("./matter.js");
    const count = await pushMetrics(await exportHub(), options);
    console.error(`Pushed ${count} samples to VictoriaMetrics.`);
  } else {
    throw new Error(usage);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
