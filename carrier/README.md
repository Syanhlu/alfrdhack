# Strawberry carrier on the Raspberry Pi

The Pi samples 50 simulated trailers (TRK-071 through TRK-120) when a request arrives. Their temperature and door readings follow a repeating ten-minute UTC clock. Everyone watching at the same time joins the same cycle. Map positions follow each truck’s separate route clock.

Truck 71’s door opens 3 minutes 40 seconds into the cycle and closes 70 seconds later. Its return air warms while the door is open and cools afterward. Truck 72 warms from 4.8°C to 9.0°C over seven minutes with its door closed, then cools over the remaining three minutes. Five minutes in, both read 7.8°C. Truck 71 is cooling and truck 72 is still warming. The other 48 trucks have staggered door openings and refrigeration cycles.

The paid TRK-072 journey view reconstructs the preceding 40 seconds with the same simulator and includes five readings ending at the current observation. The separate delivery replay in the receiving desk uses its archived readings and devnet receipts.

## Service

Install `carrier/server.mjs`, `carrier/protocol.mjs`, `carrier/sensor.mjs`, and `carrier/log.mjs` under `/opt/cold-relay/carrier` and `public/fleet-routes.mjs` under `/opt/cold-relay/public`. The unit uses Node 18 or newer from `/usr/bin/node`. Configure these in `/etc/cold-relay/strawberry.env` with owner root and mode 0600.

| Setting | Value |
| --- | --- |
| `STRAWBERRY_TOKEN` | Random bearer secret of at least 32 characters, shared with the Vercel backend |
| `STRAWBERRY_SIGNING_KEY` | Pi’s Ed25519 private report key, base64 PKCS8 DER |
| `PI_CARRIER_WALLET` | Carrier settlement wallet’s public Solana devnet address |
| `STRAWBERRY_PORT` | Optional, defaults to 18765 |

Install `cold-relay-strawberry.service` in `/etc/systemd/system/`. Run `systemctl daemon-reload` and `systemctl enable --now cold-relay-strawberry`. The process listens on `127.0.0.1`. The HTTPS ingress on the Pi should forward to that loopback port. Check it locally with `curl -fsS http://127.0.0.1:18765/health`. Keep the report signing key on the Pi. Give Vercel the matching base64 SPKI public key. Wallet creation and settlement use the fleet backend’s separate Solana credentials.

## Request and log

The gateway POSTs to `/v1/fleet/read` using a bearer token and JSON containing a fresh UUIDv4 `requestId`, ISO UTC `requestedAt`, `view`, and `tripIds`. A `fleet` request accepts up to 50 distinct fleet truck IDs. A `journey` request accepts only TRK-072. The Vercel backend checks paid access before asking for journey data. The Pi signs the JSON payload with Ed25519, binding the request, carrier wallet, simulated readings and recorded pipeline event times. An identical request can be retried in the 90-second validity window and returns the same signed result while the process remains running.

The live desk uses `POST /v1/fleet/read-stream` with the same fields and a printable `message` of up to 256 characters. The Pi streams a receipt, the start and finish of each truck's sensor poll, then its signed envelope. For the 50-truck snapshot, the Pi contacts up to ten probes at once. Each waits a variable time to simulate a wireless round trip. Each signed sample includes the trailer’s simulated coordinates at the time of that reply. The signed durations measure elapsed time with the Pi’s monotonic clock. History samples are reconstructed together after a single poll of truck 72. Progress stays provisional until the gateway verifies the signature. Simultaneous retries with an identical request ID share the original poll.

The web dashboard requests `application/x-ndjson; version=3` from the gateway. The gateway sets `positions: true` in its Pi request, which binds the coordinates to the signed response. Older web clients using version 2 or unversioned NDJSON retain their two-truck snapshot.

After verifying the pinned key and interpreting the readings, the gateway POSTs `{requestId, signature, summary}` to `/v1/fleet/log` using the same token. A matching issued response is required. The Pi returns `{requestId, loggedAt}` after flushing one agent log entry to disk. An identical recent log retry returns its original receipt, including after a restart. Service state is stored in `/var/lib/cold-relay-strawberry/agent.jsonl`, rotated at 2 MiB with one previous file. The systemd unit creates this directory for its private service user.

These wall-clock readings carry a Pi signature. The historical on-chain fingerprints belong to the receiving desk’s simulated delivery replay.
