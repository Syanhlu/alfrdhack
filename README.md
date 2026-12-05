# Cold Relay

Cold Relay helps a strawberry wholesaler decide which incoming delivery needs a call to dispatch. The Raspberry Pi runs 50 virtual refrigerated trucks. The buyer sees delivery advice for their two booked journeys. The seller operates the Pi and can inspect the underlying sensor readings.

## Try the overheating demo

Open the [buyer desk](https://alfrdhack.vercel.app/#overheating-demo) and start the overheating demo. Truck 72 starts at 4.8°C. The buyer reserves 1.00 demo USDC under a 6.0°C limit. The first reading above the limit is 6.1°C. At that point the automatic hold shows 1.00 withheld and 0.00 paid to the seller. At the end of the replay, the Pi runs the compiled Solana escrow program against signed evidence and displays its fingerprint. Demo funds stay on the Pi’s local Solana ledger.

Replay from the same screen, or open the seller link to follow that exact run. Each presentation has its own run ID. The chart shows the virtual truck’s scripted temperatures.

## Seller-created freight agreements

Create a freight agreement in the **seller console**. Choose the warming truck (TRK-072) or the in-range truck (TRK-081). The **buyer desk** shows the same offer and can reserve 1.00 demo USDC against the published 0–6°C rule. Both pages follow the same agreement. The Pi advances the seven-minute journey in accelerated time, including after both pages close.

The money starts in escrow. A temperature excursion flags a dispute immediately. At delivery, the Pi submits the signed 71-reading summary to the Solana program running locally in LiteSVM. The program leaves the full deposit in escrow after an excursion and pays the seller when all readings stayed in range. The replay uses local tokens. An explicitly funded devnet booking uses a separately configured program and wallet. [Program and setup](programs/dock/README.md)

## How the smart contract uses the report

The escrow follows three transactions: **fund the booking → publish the signed report → settle from the stored report**. Publication verifies the configured Pi’s signature, the journey, arrival time, 71-reading coverage and agreed 0–6°C bounds. The program stores the summary and signature in a booking-specific account and rejects overwrites. Settlement reads that account: zero excursions pays the carrier 1.00 USDC; any excursion leaves the full amount in escrow for review. Buyer and carrier must both sign to divide held funds; there is no unilateral refund or automatic dispute timeout.

The Pi still measures temperatures and counts excursions. A signed report on a ledger proves its source and preserves its contents; it does not independently prove sensor accuracy. Once published, settlement no longer needs the Pi online. The website replay runs this flow in its local LiteSVM ledger. The separately configured devnet flow publishes to public Solana and exposes the report’s Explorer link. [Contract source](programs/dock/src/lib.rs) · [Account layout, setup and migration](programs/dock/README.md)

## Try the two workspaces

- **Buyer desk.** Open **Strawberry arrivals** and run “Compare trucks 71 and 72. Which one should I call first?” Each journey shows its route, status and suggested action. TRK-071 includes the dispatch report with freight. **Review pass** offers a one-time 0.01 devnet USDC payment for TRK-072’s report or the receipt for an existing pass. The live activity panel times each carrier report request, signature check, pass lookup and dispatch summary. Wallet messages show the latest two-way devnet exchange and its transaction receipts. The buyer’s browser receives delivery summaries and public transaction details. All visitors to this demo share one buyer, its two booked journeys and its devnet wallet. [Open buyer desk](https://alfrdhack.vercel.app/)
- **Seller console.** The public seller console opens the carrier’s moving UK fleet map, sensor collection log, temperature and door history, and wallet receipts. The Raspberry Pi samples every six seconds even when the site is closed. **Inspect request trace** shows individual sensor calls and their timing. The seller’s report assistant can compare the underlying measurements from the last ten minutes. It marks samples reconstructed from the sensor model after a restart. [Open seller console](https://alfrdhack.vercel.app/seller)

## What goes on Solana

The journey pass pays the carrier for one delivery report. Vercel checks the finalized transfer before releasing a paid summary. Viewing a report and refreshing the dashboards incur no network fee. The first TRK-072 pass transferred 0.01 devnet USDC at finalized slot 529754883 with provider reference `cold-relay-pi-20261205-PI-072`. [View the journey payment](https://explorer.solana.com/tx/3bq7zaZ6fFqRkQT1QArJZpAPui54TKJukJatXvfaFSkoWp9nNgY2Ec3usNk1XojLEmfA9LWTnWf5HuQt9RRfwNQJ?cluster=devnet)

The seller can also choose **Send fleet request on devnet** under **Wallet messages**. This publishes two transactions. The agent sends a plain JSON array of truck numbers, such as `[71,72]` for two trucks. The live fleet request lists all 50 numbers. The carrier polls them and publishes a JSON reply containing the request transaction signature and a salted SHA-256 fingerprint of the full snapshot. The Pi stores the readings and a fresh private salt, and checks the fingerprint against the confirmed reply. A verified match tells the operator that the stored snapshot agrees with the public receipt. Assessing the physical accuracy of a sensor requires separate evidence. Both receipts link to Solana Explorer.

The agent sends one devnet lamport to the carrier with the request. The carrier sends one back with the reply. Each signer pays its own network fee. At 5,000 lamports per transaction the two fees total 0.00001 devnet SOL. The seller console shows the actual confirmed fees. Earlier demo exchanges published virtual sensor readings as reversible hex in seven reply memos. Those historical transactions are still public.

| Live role | Solana devnet public address |
| --- | --- |
| Wholesaler’s agent pays | [ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN](https://explorer.solana.com/address/ASmPZd6aypgJXjvjisr75w1btmKGbbZLZrG9L2hYKZTN?cluster=devnet) |
| Strawberry carrier receives | [EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw](https://explorer.solana.com/address/EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw?cluster=devnet) |

## Archived journey evidence

The original receiving case used two deliveries and five signed batches per journey. Its payment receipt and finalized hash anchors are available independently of the live dashboard. [Archived payment](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet) · [Batch transaction manifest](lib/anchor-manifest.json)

## Run and verify

Use Node 24 for the Vercel app. Run `npm test` for its offline tests. For the complete site run `vercel dev` with the following server-side settings. On the Pi, install the carrier service and configure its authenticated HTTPS ingress as described in the [Pi setup guide](carrier/README.md).

| Component | Responsibility |
| --- | --- |
| Buyer browser | Displays delivery status, dispatch recommendations, and the reviewed journey pass. |
| Seller browser | Displays the virtual fleet’s sensor activity and wallet receipts. |
| Vercel | Verifies the Pi signature, derives buyer summaries and manages the shared buyer’s devnet spending. |
| Raspberry Pi | Reads the simulated sensors, signs the response and acknowledges each durable agent log entry by its request ID. |

| Variable | Purpose |
| --- | --- |
| `SDP_API_KEY` | Devnet wallet read, transfer read and transfer execute access for the configured buyer wallet. |
| `PI_CARRIER_WALLET` | New active SDP carrier wallet’s public address. Configure the same address on the Pi. |
| `STRAWBERRY_ORIGIN` | HTTPS origin of the Pi ingress. |
| `STRAWBERRY_TOKEN` | Random bearer secret of at least 32 characters for Vercel-to-Pi requests. |
| `STRAWBERRY_PUBLIC_KEY` | Pi report-signing public key in base64 SPKI DER. The private key stays on the Pi. |
| `TRIP_SIGNING_KEY` | Archived demo carrier Ed25519 private key in base64 PKCS8 DER. The matching SPKI public key is pinned in `public/carrier-key.js`. Update the pin if you supply your own signer. |

Keep the buyer’s API key on Vercel, and the Pi’s private signing keys on the Pi. The Vercel gateway authenticates each Pi request with `STRAWBERRY_TOKEN`. Both demo workspaces open directly in a browser.

Run `curl -fsS https://alfrdhack.vercel.app/api/buyer` to inspect the buyer’s delivery summaries. Open `/seller` to inspect the virtual sensors and request trace. The Pi writes its durable log to `/var/lib/cold-relay-strawberry/agent.jsonl`.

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
