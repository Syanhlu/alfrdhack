# Cold Relay

Two refrigerated trucks carrying strawberries to New Covent Garden Market both report **7.8°C**. One is cooling after a stop. The other has warmed for 40 minutes with the door closed. Cold Relay lets the wholesaler buy monitoring for one journey, call dispatch while there is still time and choose which load gets the first inspection.

[Open the receiving desk](https://alfrdhack.vercel.app) · [View the TRK-072 payment on Solana devnet](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet)

## Try the receiving desk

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

## What runs

The API sends 0.01 devnet USDC from the wholesaler's demo wallet to a fixed demo carrier account through Solana Developer Platform. Each paid trip has a fixed purchase reference and idempotency key. Trips included with freight require no buyer transfer. All visitors share that demo buyer and its access. The buyer, carrier and amount are set on the server. SDP associates the trip reference with the transfer in its records. The public chain records the token movement and confirmation.

The trucks, door positions and temperatures are a replay of fictional journeys on 5 December 2026. A rule flags readings outside the shipment range and readings more than 15 minutes old. The email is editable and copyable. Resolution notes stay in the current browser tab for the session. The 6°C alert limit is fictional and applies to trailer return air in this scenario. UC Davis lists 0 ± 0.5°C and 90–95% relative humidity as optimum strawberry storage conditions. The dispatch action uses temperature trend and door state. Fruit condition still requires a physical inspection. [UC Davis strawberry handling guide](https://postharvest.ucdavis.edu/produce-facts-sheets/strawberry)

### Which clock does the proof use?

The demo replays recorded groups of readings as the journey advances. The carrier publishes a SHA-256 fingerprint of each signed group in a Solana memo. The memo contains a trip reference, a batch number and the fingerprint. The raw temperatures and door records stay off-chain. The dashboard can display a group while the independent chain check is pending.

Two times have different meanings here. **Sample time** is the time claimed by the carrier in the signed record and follows the fictional trip clock. **Block time** is Solana’s estimated time for the block containing the memo. A matching finalized memo ties that version of the report to a particular block. It cannot establish when a sensor actually measured the temperature, whether it was calibrated, or whether the fruit was damaged. [Solana block-time documentation](https://solana.com/developers/docs/rpc/http/getblocktime)

The static UI is in `public/`, Vercel Functions are in `api/`, and the server-side payment and telemetry rules are in `lib/`. The application has no runtime package dependencies.

The operator published five groups per journey on devnet before this replay. The five finalized memo fees totalled 25,000 lamports (0.000025 test SOL) per journey, paid by the carrier. The pass price is denominated in test USDC. The wholesaler’s single monitoring payment and the carrier’s ten memo transactions have separate receipts. The sample times remain the same each time a judge advances the replay. [All ten batch transactions](lib/anchor-manifest.json) · [Public fingerprint for the group edited in the demo](https://explorer.solana.com/tx/h4wuFjTuBJVL9qDXhN1KqAWuEDt5XgdxifdiJMkcGizbScAdoD28b1D6HGQ5DRepdnSnmurw7GWjui4gJtUuoEs?cluster=devnet)

## Run and verify

Use Node 24 and run `npm test`. To preview the UI with example readings, run `python3 -m http.server 8080 --directory public` and open localhost on port 8080. For the full service, run `vercel dev` with the following server-only environment variables configured.

| Variable | Purpose |
| --- | --- |
| `SDP_API_KEY` | Devnet wallet read, transfer read and transfer execute access for the configured buyer wallet. |
| `TRIP_SIGNING_KEY` | Demo carrier Ed25519 private key in base64 PKCS8 DER. The matching SPKI public key is pinned in `public/carrier-key.js`. Update the pin if you supply your own signer. |

This deployment uses one fictional carrier settlement account for paid trips. It includes the three original fleet trips alongside the receiving case. For another devnet project, set its payer, provider wallet ID and carrier address in `lib/payments.mjs` and deploy with its own server-only keys.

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
