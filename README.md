# Cold Relay

Cold Relay lets a refrigerated haulier get paid on delivery while giving the produce buyer time to inspect a load that ran warm. A carrier can finish the job weeks before its invoice is due. For example, UK operator Prigmore Haulage gives customers 30 days after the end of the invoice month under its standard terms. [Prigmore Haulage payment terms](https://www.prigmorehaulage.co.uk/terms-and-conditions)

With Cold Relay, the buyer and carrier can agree to pay on arrival. The buyer deposits the freight amount in escrow before departure, so the carrier can see the money is there. At delivery, a signed record showing the trailer stayed within the agreed temperature range releases payment. A breach keeps the money in escrow until both sides agree what to do with it.

The same readings help the buyer act before delivery. Picture two trucks heading to New Covent Garden Market. Both trailers read 7.8°C. Truck 71 opened its door at the last stop and is cooling down. Truck 72 has been warming with its door shut. The buyer can call truck 72's dispatcher while the driver can still check the refrigeration.

Built for Superteam UK's **Solana: Money That Moves** track at the ALFRD Hackathon.

[Open the buyer desk](https://alfrdhack.vercel.app/) · [Open the seller console](https://alfrdhack.vercel.app/seller) · [See the 1.00 USDC hold on Solana Explorer](https://explorer.solana.com/tx/3MBZHcWtZsB39zryGtNw5JE5X7cMxrJ4Lbg6Qwwh5k8SksC6an2yx6jkf8Qfo9mPKTPksfmt7Bz77xMTFCwCS8zE?cluster=devnet)

## Try it in two minutes

1. **Watch a freight payment go on hold.** On the buyer desk, select **Start truck 72**. The buyer reserves **1.00 virtual USDC** on the Raspberry Pi's local Solana ledger. The trailer starts at 4.8°C. At 6.1°C, the desk flags the first breach of the 6°C limit. At delivery, the contract reads the published report and confirms **1.00 withheld, 0.00 paid**. Select **View this run as seller** to see the same balance and fingerprint. **View escrow contract**, beside the amount, opens the payout rule. [Open the overheating truck](https://alfrdhack.vercel.app/#overheating) · [Read the escrow rule](https://github.com/Syanhlu/alfrdhack/blob/c554597afec9e1e50f04a2384cf8254a9091493a/programs/dock/src/lib.rs#L191-L205)
2. **Check the public payment for a dispatch report.** On the buyer desk, select **Review pass**, then **View payment on Solana Explorer**. Truck 71's report comes with freight. The shared buyer wallet already paid the carrier **0.01 devnet USDC** for truck 72, so reopening the report costs nothing. Close the receipt and select **Run report** to compare the two incoming loads. The recommendation follows the current point in the trucks' ten-minute cycle.
3. **Follow a fresh transaction on public devnet.** In the seller console, open **Wallet messages** and select **Send fleet request on devnet** when available. The agent sends the truck IDs and one lamport. The Pi polls the sensors, then its wallet sends one lamport back with a fingerprint of the readings and the original request signature. Open either receipt to inspect the memo and fee. [Completed request for 50 trucks](https://explorer.solana.com/tx/4fGLQBv64iPvpoXcT9D51EudGHKufGKsMSvZc1t5c9o2TvZg5wnhJVTAFZeuc9sTnzi2TAK6Tz2eYFT2uHRMUcMM?cluster=devnet) · [Matching carrier reply](https://explorer.solana.com/tx/5GNYL4NKwxJW9Q6Pz3Tg2UaHyKwdFiUynDEMxMs5MdyjvwLvStB1LjKkRop8gtu2aovehnLUdtArP41fPFinvdbJ?cluster=devnet)

## How the freight invoice settles

The escrow program handles a fresh booking in three transactions.

1. **Fund the booking.** The buyer deposits 1.00 USDC in a token account controlled by the program. The booking names the carrier, the truck, the arrival time and the Pi authorised to sign the report.
2. **Publish the arrival report.** At delivery, the Pi signs a summary of 71 readings taken six seconds apart. Solana checks the signature. The program stores the summary and signature in an account for that booking and rejects attempts to overwrite it. The individual readings and the salt used to fingerprint them stay off-chain.
3. **Settle from the stored report.** A separate transaction reads the published account. If all readings fall within 0–6°C, the carrier receives the full payment. One reading outside that range keeps the whole amount in escrow. Missing or invalid evidence also leaves the deposit reserved. A retry uses the stored report without asking the sensor service for it again. Dividing a disputed balance requires signatures from both the buyer and carrier.

The freight contract is deployed on public Solana devnet. We ran both bookings there using the signed arrival reports from the Pi. The **Start truck 72** button replays the journey on the Pi's local ledger, so a judge can watch the temperature cross the limit again without making another deposit. [Deployed program](https://explorer.solana.com/address/3nW1WSQLnPP6tfrD7SswVPgN4KwNW3iM5wm1H682kBa7?cluster=devnet) · [Deployment transaction](https://explorer.solana.com/tx/zyawk84tvwdQtDcEU3P4txjgZ3CsgHSrqXnZ5Lzp9q9pyZdV2CRMh38iembaFEd8Y6cxYUmXCwCTLuKohPPMKFD?cluster=devnet) · [Escrow implementation](programs/dock/README.md)

## Public devnet receipts

| Flow | What either party can check |
| --- | --- |
| Truck 72 freight settlement | The Pi recorded 50 of 71 readings outside the agreed range. The program kept **1.00 USDC in escrow** and paid the carrier **0.00**. [Finalized hold](https://explorer.solana.com/tx/3MBZHcWtZsB39zryGtNw5JE5X7cMxrJ4Lbg6Qwwh5k8SksC6an2yx6jkf8Qfo9mPKTPksfmt7Bz77xMTFCwCS8zE?cluster=devnet) · [Vault balance](https://explorer.solana.com/address/7MZGPRNpjWUXzK5NvMYhwq2tY8rNEFmk3AWqN31DPcrA?cluster=devnet) |
| Truck 81 freight settlement | All 71 readings were within range. The carrier received **1.00 USDC** and the vault balance fell to **0.00**. [Finalized payout](https://explorer.solana.com/tx/4XAWfTXhsp5u6ZWS7ARC4J7xCNyRamZ62X9bAHTeJsw4XP8ptMZgq3qCrYZZLPXaecpZTDDrGZt8Mfgy5NEE1Q3Z?cluster=devnet) |
| Journey pass on public devnet | At finalized slot `529754883`, the buyer paid 0.01 USDC and the carrier received 0.01 USDC. The gateway checks both token balances before releasing the report. After a timeout the agent looks up the same purchase before retrying. [Journey pass receipt](https://explorer.solana.com/tx/3bq7zaZ6fFqRkQT1QArJZpAPui54TKJukJatXvfaFSkoWp9nNgY2Ec3usNk1XojLEmfA9LWTnWf5HuQt9RRfwNQJ?cluster=devnet) |
| Fleet messages on public devnet | The published reply ties one batch of readings to one specific request. The raw readings and random salt stay off-chain. In the linked exchange the wallets returned the one lamport they sent and each paid a 5,000-lamport network fee. Routine sensor updates carry no blockchain fee. |

The carrier's Raspberry Pi samples 50 virtual trucks every six seconds. The seller sees raw temperature and door histories. The buyer gets dispatch advice for two bookings. Both workspaces are public for judging.

The Pi signs the readings. Inspecting the berries on arrival is still how the parties can assess damage. US produce-dispute guidance considers the contract, transit records and condition at delivery together. UC Davis puts optimum strawberry storage near 0°C. The parties in our scenario chose 6°C as the point to open a freight review. [USDA produce contracting guidance](https://www.ams.usda.gov/rules-regulations/paca/top-10-contracting-issues) · [UC Davis strawberry handling guide](https://postharvest.ucdavis.edu/produce-facts-sheets/strawberry)

## Reproduce the payment and escrow checks

With Node.js 24 and npm, install the locked dependencies. The two suites run locally with ephemeral wallets and the checked-in escrow program.

```sh
git clone https://github.com/Syanhlu/alfrdhack.git
cd alfrdhack
npm ci
npm test
npm run test:dock
```

To check the published journey pass directly against Solana devnet, run this read-only command from the repository root. The wallet address below is the carrier's public address. The expected result is **0.01 USDC at finalized slot 529754883**.

```sh
PI_CARRIER_WALLET=EsuMJ5EPjwcoYtDao7ugEN8nCkm4fYsBfhZZE2gm21tw \
  node scripts/verify-payment.mjs 3bq7zaZ6fFqRkQT1QArJZpAPui54TKJukJatXvfaFSkoWp9nNgY2Ec3usNk1XojLEmfA9LWTnWf5HuQt9RRfwNQJ PI-072
```

<details>
<summary>Run the full site or inspect the archived journeys</summary>

Use `vercel dev` with a configured carrier service. Set `STRAWBERRY_ORIGIN`, `STRAWBERRY_TOKEN` and `STRAWBERRY_PUBLIC_KEY` on the gateway so it can reach the Pi and verify its signature. Journey payments also use `SDP_API_KEY` and `PI_CARRIER_WALLET`. Keep private signing material on the Pi and the payment API key on the backend. The archived signed reports use a separate `TRIP_SIGNING_KEY`. [Pi setup](carrier/README.md) · [Escrow build and devnet setup](programs/dock/README.md)

Read the buyer's two delivery summaries with `curl -fsS https://alfrdhack.vercel.app/api/buyer`. On the seller console, **Inspect request trace** shows each sensor poll and its duration. To exercise the successful freight payout, create an agreement there for **TRK-081 · Stays within range**, then approve it on the buyer desk.

The earlier two-journey exercise published five signed batches per truck. Its receipts remain public. The operator script in `scripts/publish-batches.mjs` accepts an existing signed envelope or a report-signing key and journals submissions across retries. Earlier fleet memos contain publicly decodable virtual readings. The current exchange publishes a salted fingerprint. [Archived payment](https://explorer.solana.com/tx/5hisWh9wmdnEfVVfVYWJ84pq1K6cFJqwzNVUnyxz368QkQq7tJxDRqEChSSpvPYAE3RSsexnSRXT7BMXGXmj6YSZ?cluster=devnet) · [Batch receipt manifest](lib/anchor-manifest.json)

</details>

## Team and first pilot

Our hackathon build connects a Raspberry Pi carrier service, two browser workspaces and a Rust escrow program. The fleet is synthetic. A first pilot would pair one UK produce wholesaler with a refrigerated carrier that already records temperature and door openings. [Project contributors](https://github.com/Syanhlu/alfrdhack/graphs/contributors)

Carriers can already share live data through products such as Thermo King ColdChain Link. A buyer who gets that feed with freight has little reason to buy it again. We'd use that existing feed to compare time from delivery to payment on clean loads and count how often the parties release a temperature hold after inspection. We'd ask buyers whether the benefit justifies tying up their freight money before departure, and whether either party would pay a fee per settled journey. [Thermo King ColdChain Link](https://europe.thermoking.com/applications/connected-solutions/coldchain-link)

Before moving real freight money, we would connect calibrated sensors, give each customer its own access and wallet controls, and repeat the devnet exercise using actual delivery records supplied by both parties.
