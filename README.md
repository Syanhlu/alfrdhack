# Cold Relay

A produce wholesaler has two strawberry deliveries arriving at New Covent Garden Market and one inspection bay. Both refrigerated trucks report **7.8°C**. Which one should the receiving manager inspect first?

[Open the receiving desk](https://alfrdhack.vercel.app) · [View the TRK-072 payment on Solana devnet](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet)

## Try the receiving desk

1. Compare the free previews for TRK-071 and TRK-072. Each contains the latest return-air temperature. The readings alone leave both loads tied for inspection.
2. Review the histories the agent needs. East Kent Cold Transport includes TRK-071’s signed report with freight. Fenland Produce Haulage offers TRK-072’s history for **0.01 test USDC**. The review identifies the payer, recipient and amount before a purchase. If the shared demo wallet already owns the report, the agent reuses its receipt.
3. Compare the verified histories. TRK-071 cools from 8.3°C after a door opening. TRK-072 rises from 4.4°C to 7.8°C over 40 minutes with closed doors throughout the recorded period. See which load the agent recommends, then assign the inspection bay as the receiving manager.
4. Open the receipt in Solana Explorer. In the fleet agent, you can also check a single trip, inspect a signed report or draft an email. Drafts are available for human review.

## What the demo shows

| Judging criterion | Evidence and boundary |
| --- | --- |
| Real-world importance | The wholesaler buys the missing history to decide where to send its receiving team first. The scenario demonstrates a decision under time pressure. A pilot would need to measure whether that earlier decision saves time or avoids a loss. |
| Quality of prototype | Review, cancel or complete the purchase. Pending or unverifiable evidence leaves the decision open. Recheck the original receipt to continue. |
| Originality | One carrier includes its report and the other sells it. The agent can use both to explain why two identical readings lead to different inspection priorities. |
| Technical depth | The server validates a fixed trip, payer, recipient and price. A stable idempotency key protects retries. The agent checks the finalized buyer debit and carrier credit through Solana RPC. The browser separately verifies the signed telemetry against the carrier's pinned public key. |
| Commercial potential | Start with a London produce wholesaler receiving loads from several carriers. Ask which carriers already include history in their freight contracts and who can authorise access to each truck’s door and temperature records. In a pilot, compare the median minutes from the first high-temperature alert to a carrier response against the wholesaler’s current process. Record whether the extra history changed which load staff inspected first. |

Thermo King already lets carriers share trip reports and live vehicle data with customers. That is the pilot’s baseline. A buyer whose freight agreement includes both histories can compare them without making a payment. The commercial question is whether access to an additional carrier’s paid history changes a receiving decision often enough to justify buying it. [Thermo King ColdChain Link](https://europe.thermoking.com/applications/connected-solutions/coldchain-link)

## What runs

The API sends 0.01 devnet USDC from the wholesaler's demo wallet to a fixed demo carrier account through Solana Developer Platform. Each paid trip has a fixed purchase reference and idempotency key. Included reports require no transfer. All visitors share that demo buyer and its access. The buyer, carrier and amount are set on the server. SDP associates the trip reference with the transfer in its records. The public chain records the token movement and confirmation.

Carrier feeds are fictional snapshots from 12:00 UTC on 5 December 2026. A rule flags readings outside the shipment range and readings more than 15 minutes old. The email is editable and copyable. Resolution notes stay in the current browser tab for the session. The scenario uses a fictional shipment alert limit of 6°C. Return-air readings differ from fruit pulp temperature. A carrier signature authenticates the report. The receiving team still needs a physical inspection to determine fruit condition.

The static UI is in `public/`, Vercel Functions are in `api/`, and the server-side payment and telemetry rules are in `lib/`. The application has no runtime package dependencies.

## Run and verify

Use Node 24 and run `npm test`. To preview the UI with example readings, run `python3 -m http.server 8080 --directory public` and open localhost on port 8080. For the full service, run `vercel dev` with the following server-only environment variables configured.

| Variable | Purpose |
| --- | --- |
| `SDP_API_KEY` | Devnet wallet read, transfer read and transfer execute access for the configured buyer wallet. |
| `TRIP_SIGNING_KEY` | Demo carrier Ed25519 private key in base64 PKCS8 DER. The matching SPKI public key is pinned in `public/app.js`. Update the pin if you supply your own signer. |

This deployment uses one fictional carrier settlement account for paid trips. It includes the three original fleet trips alongside the receiving case. For another devnet project, set its payer, provider wallet ID and carrier address in `lib/payments.mjs` and deploy with its own server-only keys.

To independently check both the debit and the credit against Solana's finalized public ledger, run

```sh
node scripts/verify-payment.mjs 5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ
```

This read-only command verifies the TRK-072 buyer debit and carrier credit of 0.01 test USDC at finalized slot 529745744. The production browser test paid once, assigned the inspection bay, and reopened the reports using the original receipt.
