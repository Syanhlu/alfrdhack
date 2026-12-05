# Cold Relay

Cold Relay connects a wholesaler’s fleet agent to a Raspberry Pi acting as a strawberry carrier. The UK map follows 50 simulated refrigerated trucks. Select a dot to see its route, temperature, door state and current location as signed readings arrive. A **0.01 test USDC** journey pass unlocks recent readings for truck 72. The buyer, carrier service and agent exchange real requests. The Pi generates the sensor values locally, so the demo works without instrumented trailers. [Open the live fleet](https://alfrdhack.vercel.app/#live-fleet)

## Try the live Pi

The Raspberry Pi samples its 50 virtual truck sensors every six seconds, including while the dashboard is closed. An open dashboard automatically requests fresh signed snapshots. The activity bars show the current request, sensor replies and log write; the collection log records the result. Green means in range, yellow means an open door, and red indicates a closed trailer outside the 0–6°C range. Gray marks a truck awaiting a reading.

Open **Fleet report assistant** beside **Refresh readings**. Its prefilled question compares trucks 71 and 72 over ten minutes and ranks them for dispatch using the temperature and door history. The Pi serves signed observations from its rolling history. During the first ten minutes after a restart it fills the earlier part from its sensor model, and the report labels those samples. A verified journey pass is required for truck 72. Running a report never submits a payment.

For an on-chain snapshot, open **Wallet messages** and click **Send fleet request on devnet**. The agent signs a request to the carrier, the Pi reads the confirmed request and polls the 50 simulated trucks, and the carrier signs the reply. Select a part to see the hex and its Solana Explorer receipt. The codec packs the readings as binary fields before converting them to hex. Each memo holds at most 400 ASCII bytes, including its exchange ID, part number, count and integrity hash. The full 50-truck exchange uses one request and seven reply memos.

Each part transfers **0 SOL** and pays a devnet network fee from its sender’s dedicated message wallet. Eight parts at 5,000 lamports each cost **0.00004 test SOL** in total. The dashboard reports the actual confirmed fees. Each message wallet initially had 0.005 test SOL, with no automatic top-ups. Visitors share one publishing job and one new exchange per 90 seconds. The six-second live scan and the USDC journey pass use their existing paths. Hex memos expose the simulated data publicly on devnet.

The map moves automatically along approximate freight corridors in England, Scotland, Wales and Northern Ireland. The demo compresses roughly 100 km of travel into one minute. Trucks return on the same corridor after reaching a depot. The map and the Pi share a route clock, so each signed sample records the simulated position at the moment the Pi polled that truck.

Use **Inspect request trace** for the exact message, device calls and elapsed time from the latest scan. **Open truck 72 history** offers a separate reviewed 0.01 devnet USDC journey pass and reuses an existing payment.

The first live TRK-072 pass transferred 0.01 test USDC from the wholesaler to the Pi carrier at finalized devnet slot 529754883. Solana recorded the account setup and token transfer. The payment provider associates that transfer with the reference `cold-relay-pi-20261205-PI-072`. On a later history request, **Sent this run** shows zero and the trace links to that original receipt. [Live Pi journey payment](https://explorer.solana.com/tx/3bq7zaZ6fFqRkQT1QArJZpAPui54TKJukJatXvfaFSkoWp9nNgY2Ec3usNk1XojLEmfA9LWTnWf5HuQt9RRfwNQJ?cluster=devnet)

| Live role | Solana devnet public address |
| --- | --- |
| Wholesaler’s agent pays | [ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN](https://explorer.solana.com/address/ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN?cluster=devnet) |
| Strawberry carrier receives | [EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw](https://explorer.solana.com/address/EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw?cluster=devnet) |

The live pass has its own purchase reference, `PI-072`. All visitors use the same demo buyer. Solana records the payment. The Pi uses a separate Ed25519 key to sign measurements and keeps its agent log on its own disk. Its ten-minute simulation cycle represents two distinct trailer conditions. The paid history reconstructs recent values from that simulator. [Pi service and protocol](carrier/README.md)

## Archived journey evidence

The original receiving case used two deliveries and five signed batches per journey. Its payment receipt and finalized hash anchors are available independently of the live dashboard. [Archived payment](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet) · [Batch transaction manifest](lib/anchor-manifest.json)

## Run and verify

Use Node 24 for the Vercel app. Run `npm test` for its offline tests. For the complete site run `vercel dev` with the following server-side settings. On the Pi, install the carrier service and configure its authenticated HTTPS ingress as described in the [Pi setup guide](carrier/README.md).

| Component | Responsibility |
| --- | --- |
| Browser | Displays the request path, correlated timestamps, readings and payment review. |
| Vercel | Calls the carrier over HTTPS, checks the signed reply, asks the Pi to persist the agent summary and streams progress to the browser. Manages the buyer’s devnet spending. |
| Raspberry Pi | Reads the simulated sensors, signs the response and acknowledges each durable agent log entry by its request ID. |

| Variable | Purpose |
| --- | --- |
| `SDP_API_KEY` | Devnet wallet read, transfer read and transfer execute access for the configured buyer wallet. |
| `PI_CARRIER_WALLET` | New active SDP carrier wallet’s public address. Configure the same address on the Pi. |
| `STRAWBERRY_ORIGIN` | HTTPS origin of the Pi ingress. |
| `STRAWBERRY_TOKEN` | Shared bearer secret for authenticated Vercel-to-Pi requests. |
| `STRAWBERRY_PUBLIC_KEY` | Pi report-signing public key in base64 SPKI DER. The private key stays on the Pi. |
| `TRIP_SIGNING_KEY` | Archived demo carrier Ed25519 private key in base64 PKCS8 DER. The matching SPKI public key is pinned in `public/carrier-key.js`. Update the pin if you supply your own signer. |

The buyer’s API key belongs on Vercel. The Pi needs its report key and shared token for serving readings. To check the deployed free loop from a terminal, run

```sh
curl -fsS -N https://alfrdhack.vercel.app/api/live-fleet -H 'Content-Type: application/json' --data '{"view":"fleet"}'
```

The response is newline-delimited JSON. A successful request ends with a `complete` record carrying the request ID, parsed readings and `loggedAt`. A failed read, signature check or log acknowledgement returns an error. On the Pi the service writes to `/var/lib/cold-relay-strawberry/agent.jsonl`.

To check a live pass in a terminal, set `PI_CARRIER_WALLET` to its public address and run `node scripts/verify-payment.mjs <live-signature> PI-072`. Use the signature from the pass receipt.

### Archived payment and batch verification

To independently check both the debit and the credit against Solana's finalized public ledger, run

```sh
node scripts/verify-payment.mjs 5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ
```

This read-only command verifies the TRK-072 buyer debit and carrier credit of 0.01 test USDC at finalized slot 529745744. Reopening this trip in the shared demo reuses that payment.

To publish a group from the replay as a carrier operator, run the following from the repository with the demo carrier’s funded devnet key and the matching report key. Both inputs are base64 PKCS8 Ed25519 key files. Keep the private journal across retries so the same signed transaction can be reconciled after a timeout.

```sh
node scripts/publish-batches.mjs TRK-072 4 --carrier-key /secure/carrier-pkcs8 --report-key /secure/report-pkcs8 --journal /secure/anchor-journal
```

Use `--all` in place of the trip and group to publish both complete journeys. The publisher checks each finalized memo’s signer, group and digest and records its public transaction signature in `lib/anchor-manifest.json`. Replays use those receipts. A production integration would trigger publication from authorised carrier telemetry and give each customer its own access and wallet policy.

If the carrier already supplies a signed batch, pass `--envelope signed-group.json` or `--envelope -` for standard input in place of `--report-key` for one group. This path checks the signature, journey and expected replay readings before publishing. For a group missing from the saved manifest, the public API looks through the carrier’s latest 100 finalized transactions and verifies the single matching memo. The manifest preserves older references. The dashboard retries pending checks and allows a manual recheck when the public RPC is busy.
