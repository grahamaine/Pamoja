<p align="center"><img src="brand/banner-1500x500.png" alt="Pamoja — Services & Suppliers, East Africa, built on Solana" width="100%"></p>

# Pamoja

Pay when the service is done. Customers lock a deposit, the provider does the job, and the money releases when the customer confirms with a short code — built on Solana for local service businesses (salons, repairs, suppliers) in Uganda.

> Status: working end-to-end on Solana devnet (program `5ir5g7y8x3ENmgntpfY1nLBDxnvAJYUXZxLzMfh4kx6N`): create a job, deposit, release with a code, cancel, or refund after the deadline.

## Layout

- `counter-program/` — Anchor program (Rust). Build/deploy from WSL (solana + anchor live there).
- `frontend/` — Vite + React + wallet-adapter.

## Run

```bash
# Program (WSL)
cd counter-program && anchor build

# Frontend
cd frontend && npm install && npm run dev
```

## Test

The escrow program has 10 tests (happy path, wrong code, wrong signer, double release, double fund, early refund, refund after deadline, cancel rules). Run them against a local validator in WSL:

```bash
cd counter-program && anchor build
solana-test-validator --reset --bpf-program 5ir5g7y8x3ENmgntpfY1nLBDxnvAJYUXZxLzMfh4kx6N target/deploy/counter_program.so &
ANCHOR_PROVIDER_URL=http://127.0.0.1:8899 ANCHOR_WALLET=~/.config/solana/id.json npx ts-mocha -p ./tsconfig.json -t 1000000 tests/escrow.ts
```

## Roadmap

1. Done: escrow program (`create_job`, `fund_job`, `release`, `cancel`, `refund`) and the frontend job flow. See [`docs/escrow-design.md`](docs/escrow-design.md).
2. SMS delivery of the confirmation code (Africa's Talking).
3. Mobile money and bank transfer on-ramp via a payment partner.
4. x402 pay-per-request API for provider reputation lookups.
