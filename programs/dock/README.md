# Dock escrow

One booking reserves 1.00 devnet USDC (1,000,000 token units) in an SPL Token account controlled by a program-derived address. Every transfer and its corresponding state transition execute in the same transaction. The buyer funds the booking once. The API then publishes the signed dock arrival to a program-owned account and, after confirming publication, submits a separate settlement transaction that reads that account. A confirmed booking can be retried after an interruption. The program rejects repeat settlement.

| Evidence for the booked journey | Carrier receives | Remains in escrow |
| --- | ---: | ---: |
| All 71 readings are between 0 and 6°C inclusive | 1.00 | 0.00 |
| Any verified reading outside the agreed range | 0.00 | 1.00 for review |
| Missing, malformed or unauthenticated evidence | 0.00 | 1.00 awaiting evidence |

The 0–6°C range is the agreed term for these two strawberry bookings. Air temperature alone does not establish responsibility for damage. After a review, the buyer and carrier can jointly sign a split of the remaining balance. Both signatures are also accepted to recover a funded booking if the Pi never reports arrival. No party can withdraw a disputed balance alone.

## Replay and evidence

The fixed replay uses TRK-081 and TRK-072 arriving at 12:07 UTC on 5 December 2026. The Pi reconstructs 71 virtual readings six seconds apart. It archives the readings privately with a random salt and signs an 87-byte summary. The message contains the domain CRDOCK02, truck number, arrival time, carrier wallet, sample count, excursion count, agreed limits in tenths of a degree and a salted SHA-256 fingerprint of the private record. Both parties can download the signed summary. Only the Pi keeps the individual readings and salt. The program trusts the configured Pi to count excursions accurately. Its signature identifies the source, and the fingerprint binds that source to a particular record.

Solana verifies the signature through its Ed25519 precompile during report publication (instruction 3). Publication requires the immediately preceding instruction to verify the configured Pi key and a self-contained message matching the funded booking. It checks the chain clock, sample count and limits, then stores the 87-byte summary followed by its 64-byte signature in a 151-byte account. The account address is derived with `createWithSeed(buyer, "report-<truck-number>-<arrival-seconds>", program)`. Account creation and publication are atomic; the program rejects overwrites.

Settlement (instruction 1) reads that stored account, validates its address, owner, size and booking fields, and pays only when its excursion count is zero. It takes no off-chain report or signature-verification instruction. The escrow retains the SHA-256 fingerprint of the stored summary. Downloads also read the signed summary from Solana, so settlement retries and evidence downloads no longer require the Pi once the report is published. The raw temperatures and salt remain private on the Pi: storing its report on-chain does not independently validate its measurements or excursion count.

The demo replays a past arrival. A physical deployment needs its own authenticated arrival event and sensor history.

## Seller and buyer walkthrough

The Raspberry Pi runs the same compiled escrow program in LiteSVM for the website walkthrough. **Create agreement** on the seller screen proposes the freight terms. The buyer approves the local 1.00 USDC demo deposit once. The signed Pi state flags a breach during the journey, while the full amount is already in escrow. At the end of the window the adapter publishes the verified Pi report to the local ledger, then submits a separate transaction that reads that account and releases the token to the carrier or retains it for dispute.

The Pi persists each demonstration agreement and its signed outcome. The adapter reconstructs its ephemeral Solana ledger from that agreement for each transition, runs actual SPL token transfers and checks the vault and recipient balances. The local ledger has no public Explorer account or payment and needs no funded wallet. The separate, explicitly approved devnet controls below use the public network.

## Build and run locally

From the repository root, use Node 24 to run the Pi's local escrow checks. These use the checked-in sBPFv0 program and LiteSVM 0.6 with ephemeral wallets.

```sh
npm ci
npm run test:dock
```

Both binaries are built from [the same Rust source](src/lib.rs). Devnet requires sBPFv3 for new deployments. The Pi runtime uses sBPFv0. To rebuild, use `cargo-build-sbf` 4.2 or later and the Anza platform tools. [Anza's sBPFv3 build guide](https://github.com/anza-xyz/cargo-build-sbf#sbfpv3-migration)

```sh
cargo build-sbf --arch v3 --tools-version v1.58 --manifest-path programs/dock/Cargo.toml --sbf-out-dir target/devnet
cargo build-sbf --arch v0 --tools-version v1.58 --manifest-path programs/dock/Cargo.toml --sbf-out-dir target/pi
DOCK_SBF=target/pi/cold_relay_dock.so npm run test:dock
```

The public devnet binary is `programs/dock/cold_relay_dock_devnet.so` (sBPFv3, ELF flags 3, SHA-256 `e86166c81992ec5cdca3f0245d97770572d698e0d3939e4ee7e296eadb6873dd`). The Pi loads `programs/dock/cold_relay_dock.so`. The v3 binary was checked with the instruction-level escrow cases on LiteSVM 1.6.3.

## Devnet dashboard configuration

Deploy `programs/dock/cold_relay_dock_devnet.so` on devnet before configuring the dashboard. Set `DOCK_PROGRAM_ID` to its program address and `DOCK_BUYER_SIGNING_KEY` to the base64 PKCS8 Ed25519 key for a dedicated devnet buyer. Fund that wallet with devnet SOL for fees and rent and up to 2.00 devnet USDC in its associated token account for the two fixed bookings. The carrier's USDC account is created idempotently as part of settlement. Use the existing `PI_CARRIER_WALLET`, `STRAWBERRY_PUBLIC_KEY`, `STRAWBERRY_ORIGIN` and `STRAWBERRY_TOKEN`. Install `carrier/dock.mjs` alongside the updated `carrier/server.mjs`. The dashboard shows configuration status until the contract and keys are available.

`GET /api/dock?tripId=TRK-072` reads escrow state and reports whether its signed report is published. The dashboard's explicit funding button posts only a fixed trip ID. The backend deposits the holdback, verifies and publishes the signed arrival, then settles from the stored report. This uses three transactions on a fresh booking and requires additional test SOL for the report account's rent and publication fee. If the Pi or RPC is interrupted, resume the same booking; an already published report is reused without fetching the Pi. Only two fixed bookings are exposed. Each escrow address is derived from the buyer, program, trip and arrival. Both the escrow and the stored report have Solana Explorer links. The joint-resolution instruction builder is exported from `lib/dock-escrow.mjs` for use by both signers. This prototype has not received an independent contract audit.

Deploy the updated program and backend together: the old settlement instruction supplied the instructions sysvar, while the new one supplies the stored report account. Previously settled bookings cannot be replayed or retroactively published through this flow. For a fresh two-case demo, deploy under a new program ID and configure `DOCK_PROGRAM_ID` accordingly; existing escrows remain under their original program. Keep the original program and signing configuration available for resolving any old held funds.
