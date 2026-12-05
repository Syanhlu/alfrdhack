# Cold Relay

A wholesaler monitors refrigerated shipments across carriers. The dashboard flags warm or stale readings, drafts a carrier email for review, and buys the full signed trip report with one Solana devnet payment. Temperature updates carry no blockchain fee.

**[Open the dashboard](https://alfrdhack.vercel.app)** · **[Verified strawberry-trip payment](https://explorer.solana.com/tx/3TPEBrA91LihD6N48n7fJMBWBNSrPjqsY5oxFTq3Q8EV5z6PkD84EpVv13oPEJZKGNeyy9Jr9hoXuf4XDeVrJGGF?cluster=devnet)**

## Try the demo

1. Open **Strawberries**. The last reading was 7.8°C against the shipment's 6°C upper limit. Review the carrier email draft.
2. Under **Trip access**, open the receipt for truck TRK-042 or select **Verify signed feed**. The browser verifies the carrier's Ed25519 signature and expands the four-point preview to all twelve readings.
3. Select **Table grapes** to see a stale sensor. On an unpaid trip, **Pay 0.01 test USDC** buys the signed report using the shared demo wallet. Repeating the purchase returns the existing receipt. A pending transfer stays pending until its original receipt can be checked.

## What runs

The API sends 0.01 devnet USDC from the wholesaler's demo wallet to a fixed demo carrier account through Solana Developer Platform. The three fixed trips each have one purchase reference and one idempotency key. All visitors share that demo buyer and its access. The buyer, carrier and amount are set on the server. SDP associates the trip reference with the transfer in its records. The public chain records the token movement and confirmation.

All three carrier feeds are fictional snapshots from 12:00 UTC on 5 December 2026. A rule flags readings outside the shipment range and readings more than 15 minutes old. The email is editable and copyable. Resolution notes stay in the current browser tab for the session. The signed report records what the demo carrier reported. Assessing actual cargo condition would require real sensors and a carrier integration.

The static UI is in `public/`, Vercel Functions are in `api/`, and the server-side payment and telemetry rules are in `lib/`. The application has no runtime package dependencies.

## Run and verify

Use Node 24 and run `npm test`. To preview the UI with example readings, run `python3 -m http.server 8080 --directory public` and open localhost on port 8080. For the full service, run `vercel dev` with the following server-only environment variables configured.

| Variable | Purpose |
| --- | --- |
| `SDP_API_KEY` | Devnet wallet read, transfer read and transfer execute access for the configured buyer wallet. |
| `TRIP_SIGNING_KEY` | Demo carrier Ed25519 private key in base64 PKCS8 DER. The matching SPKI public key is pinned in `public/app.js`. Update the pin if you supply your own signer. |

This deployment uses a single fictional carrier settlement account across its three trips. For another devnet project, set its payer, provider wallet ID and carrier address in `lib/payments.mjs` and deploy with its own server-only keys.

To independently check both the debit and the credit against Solana's finalized public ledger, run

```sh
node scripts/verify-payment.mjs 3TPEBrA91LihD6N48n7fJMBWBNSrPjqsY5oxFTq3Q8EV5z6PkD84EpVv13oPEJZKGNeyy9Jr9hoXuf4XDeVrJGGF
```

The expected result is a buyer debit and carrier credit of 0.01 test USDC at slot 529739717. This command is read-only.
