# IKEA Smart Home metrics exporter

A TypeScript CLI that pairs with one IKEA Matter hub (such as DIRIGERA) and exports snapshots of the values it exposes over Matter to JSON or VictoriaMetrics.

## Setup

Use Node.js 20.19 or later. Run the CLI on the same local network as the hub, with IPv6 and multicast DNS available.

```sh
npm ci
npm run build
```

In IKEA Home smart, open Matter sharing for the hub and generate a **manual pairing code**. While the sharing window is open, run:

```sh
node dist/cli.js init
```

Enter the code when prompted. The CLI does not take the code as a command-line argument. It saves the pairing and controller credentials under `~/.local/state/ikea-client` by default. To use a different private directory, set `IKEA_CLIENT_STATE_DIR` to the same path for both commands. Keep that directory private and persistent; it's needed to reconnect. Pair only with a hub you trust: this CLI uses matter.js's default attestation behavior without a configured DCL trust store.

## Export

```sh
node dist/cli.js export metrics.json
node dist/cli.js export - | jq .
```

Alternatively, use `npm run --silent cli -- export -`; `--silent` suppresses npm's own stdout banner. The CLI sends diagnostics to stderr and returns a nonzero status on failure.

Every export reads a fresh snapshot, including bridged endpoints. It includes known readable application attributes, power-source attributes (including batteries), and bridged-device labels and reachability when available. It omits vendor-specific attributes it cannot interpret, global metadata, and administrative clusters. It cannot export values the hub does not expose through Matter, and it does not export events or history.

```json
{
  "collectedAt": "2026-11-23T12:00:00.000Z",
  "metrics": [
    {
      "endpointId": 3,
      "clusterId": 1026,
      "attributeId": 0,
      "cluster": "TemperatureMeasurement",
      "attribute": "MeasuredValue",
      "value": 2150
    }
  ]
}
```

Values use native Matter units (for example, `2150` is `21.50 °C`). Big integers are decimal strings to preserve precision, byte strings are hexadecimal, and Matter nulls remain JSON `null`.

## Push to VictoriaMetrics

`push` reads a fresh snapshot from the paired hub and POSTs newline-delimited JSON to the full import URL you supply:

```sh
node dist/cli.js push --url http://localhost:8428/api/v1/import
node dist/cli.js push --url https://metrics.example/api/v1/import \
  --credentials /path/to/credentials.json
```

Without credentials, the request is anonymous. For HTTP Basic authentication, either pass both `--user` and `--password` or supply a JSON file:

```json
{"user": "ikea", "password": "your-password"}
```

Use HTTPS for remote authenticated requests and keep the credentials file private (for example, `chmod 600`). Prefer the file over `--password`, which can expose the password in shell history and process listings.

Each series is named `ikea_matter_<cluster>_<attribute>` in snake case and labelled with `endpoint_id`, `cluster_id`, and `attribute_id`. Samples use the snapshot timestamp in milliseconds and native Matter units. Booleans become `0` or `1`; large integers can lose precision because VictoriaMetrics stores floating-point values. Text, nulls, and structured values are not pushed. HTTP errors return a nonzero exit status.
