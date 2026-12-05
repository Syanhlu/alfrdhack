# Cold Relay

Cold Relay connects a wholesaler’s fleet agent to a Raspberry Pi acting as a strawberry carrier. The UK map follows 50 simulated refrigerated trucks. Select a dot to see its route, then request a free fleet snapshot for the temperature, door state and location of each truck. A **0.01 test USDC** journey pass unlocks recent readings for truck 72. The buyer, carrier service and agent exchange real requests. The Pi generates the sensor values locally, so the demo works without instrumented trailers. [Open the live fleet](https://alfrdhack.vercel.app/#live-fleet)

## Try the live Pi

Choose **Start 10-minute watch** for repeated free snapshots of the 50 trucks. The first scan starts immediately. The dashboard requests another roughly every six seconds and updates when the Pi's signed readings arrive. Select a truck on the map to follow its temperature and door state. You can stop the watch early. Each refresh uses the existing carrier connection, so the watch makes zero Solana transfers and incurs zero network fees. The paid journey pass is a separate action.

For an on-chain snapshot, open **Wallet messages** and click **Send fleet request on devnet**. The agent signs a request to the carrier, the Pi reads the confirmed request and polls the 50 simulated trucks, and the carrier signs the reply. Select a part to see the hex and its Solana Explorer receipt. The codec packs the readings as binary fields before converting them to hex. Each memo holds at most 400 ASCII bytes, including its exchange ID, part number, count and integrity hash. The full 50-truck exchange uses one request and seven reply memos.

Each part transfers **0 SOL** and pays a devnet network fee from its sender’s dedicated message wallet. Eight parts at 5,000 lamports each cost **0.00004 test SOL** in total. The dashboard reports the actual confirmed fees. Each message wallet initially had 0.005 test SOL, with no automatic top-ups. Visitors share one publishing job and one new exchange per 90 seconds. The six-second watch and the USDC journey pass use their existing paths. Hex memos expose the simulated data publicly on devnet.

The map moves automatically along approximate freight corridors in England, Scotland, Wales and Northern Ireland. The demo compresses roughly 100 km of travel into one minute. Trucks return on the same corridor after reaching a depot. The map and the Pi share a route clock, so each signed sample records the simulated position at the moment the Pi polled that truck.

1. Click **Request fleet readings**, or type **Check all trucks** in the fleet agent. Open **Request trace** to see the message sent to the Pi. The Pi polls up to ten truck sensors at once. Expand a truck to see the request, reply and measured time in milliseconds.
2. Wait for **Logged on Pi**. The Vercel agent verifies the Pi signature, carrier wallet and request ID, parses the signed readings and asks the Pi to save the summary. The loop finishes after the Pi flushes the log entry to disk. Match the request ID in **Request log** to the trace. **Total time** measures the run in the browser. Individual rows report timings for the work they describe, and sensor waits are already included in the Pi processing time.
3. Click **Review truck 72 pass**. Check the payer, recipient and amount. Cancel to test the review without paying. Approve to pay **0.01 test USDC** once for the shared demo journey. A prior purchase shows an existing receipt. The backend checks the finalized debit and credit before requesting the paid view, which adds five simulated readings from the last 40 seconds. Expand **Devnet wallets** for the payment receipt.

The first live TRK-072 pass transferred 0.01 test USDC from the wholesaler to the Pi carrier at finalized devnet slot 529754883. Solana recorded the account setup and token transfer. The payment provider associates that transfer with the reference `cold-relay-pi-20261205-PI-072`. On a later history request, **Sent this run** shows zero and the trace links to that original receipt. [Live Pi journey payment](https://explorer.solana.com/tx/3bq7zaZ6fFqRkQT1QArJZpAPui54TKJukJatXvfaFSkoWp9nNgY2Ec3usNk1XojLEmfA9LWTnWf5HuQt9RRfwNQJ?cluster=devnet)

| Live role | Solana devnet public address |
| --- | --- |
| Wholesaler’s agent pays | [ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN](https://explorer.solana.com/address/ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN?cluster=devnet) |
| Strawberry carrier receives | [EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw](https://explorer.solana.com/address/EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw?cluster=devnet) |

The live pass has its own purchase reference, `PI-072`. All visitors use the same demo buyer. Solana records the payment. The Pi uses a separate Ed25519 key to sign measurements and keeps its agent log on its own disk. Its ten-minute simulation cycle represents two distinct trailer conditions. The paid history reconstructs recent values from that simulator. [Pi service and protocol](carrier/README.md)

## Try the archived journey replay

The replay follows two loads due at New Covent Garden Market on 5 December 2026. Both trailers read 7.8°C. One is cooling after a stop and the other warmed for 40 minutes with the door closed. Its `TRK-072` purchase and ten batch fingerprints use the original carrier account. [Open the replay](https://alfrdhack.vercel.app/#receiving-case) · [Archived TRK-072 payment receipt](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet)

1. Compare the two deliveries due five minutes apart. One inspection bay is available.
2. Approve monitoring for the journey. East Kent Cold Transport includes TRK-071 with freight. The wholesaler’s agent can buy TRK-072 from Fenland Produce Haulage for **0.01 test USDC** until delivery. The manager reviews the amount and the recipient. The backend handles the wallet, checks for an existing purchase, and charges at most once for the trip.
3. Follow the journey replay. Both trailers reach 7.8°C. TRK-071 is cooling after a door opening. TRK-072 has warmed from 4.4°C to 7.8°C in 40 minutes with the door recorded closed at every sample. Ask dispatch to check TRK-072’s refrigeration and put it first for inspection. The receiving manager can edit the draft before contacting the carrier.
4. At delivery, verify the journey, change one reading in a demo copy, and verify it again. Compare that batch with its original public receipt. The carrier’s signature identifies who signed the original data. The Solana receipt lets the wholesaler or carrier point to the particular version published earlier.

## What the demo shows

| Judging criterion | What to look for |
| --- | --- |
| Real-world importance | The wholesaler learns which dispatch team to contact before either load arrives. |
| Quality of prototype | Follow the review, cancel, purchase and receipt-reuse paths. A pending payment can be checked again without sending another transfer. |
| Originality | A buyer can combine monitoring included in one freight agreement with paid access from a second carrier, then make a single receiving decision. |
| Technical and research depth | The agent checks the finalized USDC debit and credit. The browser checks the signed readings and compares batch fingerprints with carrier-authorised Solana memos. A stale or incomplete history leaves the inspection order open. |
| Commercial or deployment potential | The first customer to interview is a wholesaler using occasional carriers. Onboarding needs permission to share a trip’s existing sensor feed and a dispatch contact who can act while the truck is en route. |

The organisers describe this as a payments and stablecoins track. Their starter kit lists a working devnet demo, public transaction signature, usable README and credible financial use case. [Event brief](https://luma.com/jl7wx52x) · [Solana starter submission rubric](https://github.com/trilltino/alfrd-solana-kit#submission)

## Would anyone buy this?

UK fresh-food supplier Reynolds already uses two vehicle probes and alerts its staff when a load moves outside its configured range. Thermo King already lets carriers grant customers time-limited access to live vehicle data and detailed reports. A carrier portal or a link included with the freight is the first alternative to test. [Quartix’s Reynolds case study](https://www.quartix.com/en-gb/blog/monitoring-temperature-controlled-transport/) · [Thermo King ColdChain Link](https://europe.thermoking.com/applications/connected-solutions/coldchain-link)

Start with one wholesaler and two carriers. Review recent shipments to establish who could see each feed, how long it took to obtain access, and who was able to respond. Then compare time from first alert to dispatch response, changes in inspection order, and how often a wholesaler actually pays for an uncovered trip. Ask each carrier whether it can license that data. The one-cent demo price establishes how the payment works. Pricing, carrier integration costs and the buyer’s willingness to pay need a pilot.

## What runs in the replay

The API sends 0.01 devnet USDC from the wholesaler's demo wallet to a fixed demo carrier account through Solana Developer Platform. Each paid trip has a fixed purchase reference and idempotency key. Trips included with freight require no buyer transfer. All visitors share that demo buyer and its access. The buyer, carrier and amount are set on the server. SDP associates the trip reference with the transfer in its records. The public chain records the token movement and confirmation.

The trucks, door positions and temperatures are a replay of fictional journeys on 5 December 2026. A rule flags readings outside the shipment range and readings more than 15 minutes old. The email is editable and copyable. Resolution notes stay in the current browser tab for the session. The 6°C alert limit is fictional and applies to trailer return air in this scenario. UC Davis lists 0 ± 0.5°C and 90–95% relative humidity as optimum strawberry storage conditions. The dispatch action uses temperature trend and door state. Fruit condition still requires a physical inspection. [UC Davis strawberry handling guide](https://postharvest.ucdavis.edu/produce-facts-sheets/strawberry)

### Which clock do the archived fingerprints use?

The demo replays recorded groups of readings as the journey advances. The carrier publishes a SHA-256 fingerprint of each signed group in a Solana memo. The memo contains a trip reference, a batch number and the fingerprint. The raw temperatures and door records stay off-chain. The dashboard can display a group while the independent chain check is pending.

Two times have different meanings here. **Sample time** is the time claimed by the carrier in the signed record and follows the fictional trip clock. **Block time** is Solana’s estimated time for the block containing the memo. A matching finalized memo ties that version of the report to a particular block. It cannot establish when a sensor actually measured the temperature, whether it was calibrated, or whether the fruit was damaged. [Solana block-time documentation](https://solana.com/developers/docs/rpc/http/getblocktime)

The static UI is in `public/`, Vercel Functions are in `api/`, and the server-side payment and telemetry rules are in `lib/`. The application has no runtime package dependencies.

The operator published five groups per journey on devnet before this replay. The five finalized memo fees totalled 25,000 lamports (0.000025 test SOL) per journey, paid by the carrier. The pass price is denominated in test USDC. The wholesaler’s single monitoring payment and the carrier’s ten memo transactions have separate receipts. The sample times remain the same each time a judge advances the replay. [All ten batch transactions](lib/anchor-manifest.json) · [Public fingerprint for the group edited in the demo](https://explorer.solana.com/tx/h4wuFjTuBJVL9qDXhN1KqAWuEDt5XgdxifdiJMkcGizbScAdoD28b1D6HGQ5DRepdnSnmurw7GWjui4gJtUuoEs?cluster=devnet)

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
