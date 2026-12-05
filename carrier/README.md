# Strawberry carrier on the Raspberry Pi

The Pi samples 50 virtual trailers (TRK-071 through TRK-120) every six seconds and polls individual sensors on request. Their temperature and door readings follow a repeating ten-minute UTC clock. Everyone watching at the same time joins the same cycle. Map positions follow each truck’s separate route clock.

Truck 71’s door opens 3 minutes 40 seconds into the cycle and closes 70 seconds later. Its return air warms while the door is open and cools afterward. Truck 72 warms from 4.8°C to 9.0°C over seven minutes with its door closed, then cools over the remaining three minutes. Five minutes in, both read 7.8°C. Truck 71 is cooling and truck 72 is still warming. The other 48 trucks have staggered door openings and refrigeration cycles.

The carrier stores ten minutes of sensor history in memory, including while the dashboards are closed. The Vercel gateway checks the signature and age of the window from authenticated `GET /v1/fleet/history`. The public seller console shows the full virtual fleet. Startup reconstruction is marked by `reconstructedBefore`. On the shared buyer desk, Vercel uses observed history to derive status and dispatch advice for the buyer's two booked journeys. Only TRK-072's buyer report requires a verified paid pass.

## Service

For the freight agreement demo, install the locked Node dependencies with `npm ci --include=dev --include=optional` on the Pi and copy the escrow program and agreement modules as described in the [program setup](../programs/dock/README.md).

Install `carrier/dock.mjs`, `carrier/history.mjs`, `carrier/server.mjs`, `carrier/protocol.mjs`, `carrier/sensor.mjs`, `carrier/log.mjs`, `carrier/memo-exchange.mjs`, `carrier/memo-chain.mjs`, and `carrier/solana-rpc.mjs` under `/opt/cold-relay/carrier`. Install `public/fleet-routes.mjs` and `public/fleet-memo-codec.mjs` under `/opt/cold-relay/public`. The unit uses `/usr/bin/node` (tested with Node 24). Configure these in `/etc/cold-relay/strawberry.env` with owner root and mode 0600.

| Setting | Value |
| --- | --- |
| `STRAWBERRY_TOKEN` | Random bearer secret of at least 32 characters, shared with the Vercel backend |
| `STRAWBERRY_SIGNING_KEY` | Pi’s Ed25519 private report key, base64 PKCS8 DER |
| `PI_CARRIER_WALLET` | Carrier settlement wallet’s public Solana devnet address |
| `MEMO_AGENT_SIGNING_KEY` | Optional. Devnet signer for the agent request memo, base64 PKCS8 Ed25519 |
| `MEMO_CARRIER_SIGNING_KEY` | Optional. Separate devnet reply signer, same format |
| `STRAWBERRY_PORT` | Optional, defaults to 18765 |

Install `cold-relay-strawberry.service` in `/etc/systemd/system/`. Run `systemctl daemon-reload` and `systemctl enable --now cold-relay-strawberry`. The process listens on `127.0.0.1`. The HTTPS ingress on the Pi should forward to that loopback port. Check it locally with `curl -fsS http://127.0.0.1:18765/health`. Keep the report signing key on the Pi. Give Vercel the matching base64 SPKI public key. Wallet creation and settlement use the fleet backend’s separate Solana credentials.

Visitors can open both demo workspaces directly. The Vercel gateway uses the Pi bearer token for requests to the sensor service.

## Request and log

The gateway POSTs to `/v1/fleet/read` using a bearer token and JSON containing a fresh UUIDv4 `requestId`, ISO UTC `requestedAt`, `view`, and `tripIds`. A `fleet` request accepts up to 50 distinct fleet truck IDs. A `journey` request accepts only TRK-072. The older single-truck journey request checks a finalized pass. The seller’s full-history endpoint includes every truck. The Pi signs the JSON payload with Ed25519, binding the request, carrier wallet, simulated readings and recorded pipeline event times. An identical request can be retried in the 90-second validity window and returns the same signed result while the process remains running.

The live desk uses `POST /v1/fleet/read-stream` with the same fields and a printable `message` of up to 256 characters. The Pi streams a receipt, the start and finish of each truck's sensor poll, then its signed envelope. For the 50-truck snapshot, the Pi contacts up to ten probes at once. Each waits a variable time to simulate a wireless round trip. Each signed sample includes the trailer’s simulated coordinates at the time of that reply. The signed durations measure elapsed time with the Pi’s monotonic clock. History samples are reconstructed together after a single poll of truck 72. Progress stays provisional until the gateway verifies the signature. Simultaneous retries with an identical request ID share the original poll.

The seller dashboard requests `application/x-ndjson; version=3` from the gateway. The gateway sets `positions: true` in its Pi request, which binds the coordinates to the signed response. Older web clients using version 2 or unversioned NDJSON retain their two-truck snapshot.

After verifying the pinned key and interpreting the readings, the gateway POSTs `{requestId, signature, summary}` to `/v1/fleet/log` using the same token. A matching issued response is required. The Pi returns `{requestId, loggedAt}` after flushing one agent log entry to disk. An identical recent log retry returns its original receipt, including after a restart. Service state is stored in `/var/lib/cold-relay-strawberry/agent.jsonl`, rotated at 2 MiB with one previous file. The systemd unit creates this directory for its private service user.

## On-chain fleet messages

Supply both optional memo keys and fund their wallets with devnet SOL for fees. The seller starts an exchange from the console. Vercel authenticates its request to `POST /v1/fleet/memos` on the Pi. An authenticated GET returns progress, with a 90-second cooldown between jobs. Routine tracking uses the signed Pi feed and incurs no blockchain fees.

The current exchange uses one agent request memo and one carrier reply memo. After verifying the request on Solana, the Pi polls all 50 sensors, generates a fresh 32-byte random salt and computes SHA-256 over the serialized protocol identifier, exchange ID, salt and readings. The request memo is a plain JSON array of truck numbers. The reply memo is JSON with the request transaction signature and a base64url-encoded digest. Each memo transaction includes a one-lamport system transfer to the other dedicated devnet wallet. The salt and sensor readings stay in the Pi journal. The public seller console displays the verified virtual readings through the gateway. Wallet addresses, request details, timestamps, fees and the reply fingerprint are public.

The Pi saves the signed bytes to `memo-exchange.json` in the service state directory before broadcasting. A restart of a current exchange reuses those bytes. A confirmed reply must match the exact signed transaction and fingerprint. Earlier completed exchanges used publicly decodable sensor readings. Those receipts remain on devnet. An interrupted job from that old format stops on migration.
