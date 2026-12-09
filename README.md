# WarungPay

**Agent-payable F&B invoices with Confirmation of Payee — on QDay Aevum Testnet.**

A small food stall (*warung*) issues an invoice in **tUSD8**. A payer **agent**
receives the invoice, first verifies *who it is paying* — a Confirmation of
Payee (CoP) name check against the name the merchant registered on-chain —
and only then pays the exact invoice amount, gaslessly, with a single
EIP-3009 signature that a relayer submits. If the name doesn't match, the
agent **refuses to pay**. Right amount, wrong person is the scam this kills.

Built for the **QDay Aevum Builder Challenge #1** (tracks: *Invoice Payments*
× *Native AI Assistants*, with *Confirmation of Payee* as the safety layer).

![flow](https://img.shields.io/badge/chain-QDay%20Aevum%20Testnet%2044005-blue) ![token](https://img.shields.io/badge/token-tUSD8-green) ![license](https://img.shields.io/badge/license-MIT-yellow)

## The problem

Small F&B merchants in Indonesia increasingly get paid by transfer, and
increasingly get scammed by transfers to look-alike accounts: a name that is
*almost* the shop's name on a different wallet. Banks in several countries
answer this with **Confirmation of Payee** — before you pay, the system shows
you the account holder's registered name and makes you confirm it. Agent
payments make the problem sharper: an autonomous agent paying invoices at
machine speed will happily pay the wrong "Warung Bu Sari" a thousand times.
WarungPay puts the CoP check *inside* the agent's payment path, enforced by
an on-chain payee registry, so the check can't be skipped.

## How it works

```
 Merchant (warung)                WarungPay contract              Payer agent
 ─────────────────                ──────────────────              ───────────
 registerPayee("Warung Bu Sari") ─▶ payee registry (name⇄address)
 createInvoice(3.75, memo) ──────▶ invoice #0 (OPEN)
                                                              reads invoice #0
                                                              CoP: verifyPayee(merchant,
                                                                   "Warung Bu Sari") ✓
                                                              signs EIP-3009
                                                              ReceiveWithAuthorization
                                                                 (off-chain, no gas)
 Relayer submits ───────────────▶ payInvoiceWithAuthorization()
                                    receiveWithAuthorization(payer→contract)
                                    transfer(contract→merchant, exact amount)
                                    invoice #0 = PAID, Paid event = receipt
```

Two payment modes:

| Mode | How | Payer needs |
|---|---|---|
| **Gasless** (default) | Payer signs an EIP-3009 `ReceiveWithAuthorization` off-chain; a relayer submits `payInvoiceWithAuthorization`. The authorization **nonce is derived from the invoice id**, so a signature can only ever settle that one invoice. | tUSD8 only — no gas token, no approval transaction |
| **Standard** | Payer approves the contract, then calls `payInvoice`. | tUSD8 + a little tQDAY gas |

Safety properties (the "Safety, trust & controls" story):

- **Confirmation of Payee before signing.** The agent resolves the merchant's
  registered name on-chain and compares it to the name the user expected.
  Mismatch → no signature, no payment. The check is strict (exact match).
- **Exact-amount settlement.** The amount always comes from the invoice
  itself. Nobody can mark an invoice paid with a dust payment, and nobody can
  overpay by fat-fingering an amount.
- **One invoice, one payment, one signature.** Invoice state machine
  (OPEN → PAID/CANCELLED), token-side EIP-3009 nonce tracking, and the
  invoice-bound nonce together make replays impossible.
- **Only registered payees can issue invoices**, so every invoice carries
  CoP data. (QDay's ERC-8004 registry is still in internal testing, so the
  name⇄address directory lives in the WarungPay contract itself, as the
  challenge brief suggests.)

## Repository layout

```
contracts/WarungPay.sol   the contract: payee registry (CoP), invoices, both payment modes
contracts/MockUSD8.sol    LOCAL TESTING ONLY mock with EIP-3009, domain-shaped like tUSD8
agent/agent.mjs           the payer agent: CoP check → sign → pay → receipt (CLI)
scripts/compile.mjs       solc-js build, pinned to Shanghai EVM (Aevum has no Cancun opcodes)
scripts/deploy.mjs        deploy WarungPay to a chain
scripts/merchant.mjs      merchant side: register payee name + create an invoice
scripts/demo-local.mjs    the whole flow on a local Aevum mirror (ganache), incl. the CoP refusal test
scripts/demo-testnet.mjs  the whole flow on the real Aevum testnet (needs faucet funds)
web/server.mjs            zero-dependency dashboard: CoP checker + live invoice board
Dockerfile                packaged dashboard demo
```

## Run it

You need Node 22+.

### 1. Local demo (no funds, no network)

```bash
npm install
npm run demo:local
```

This starts a local mirror of Aevum (chain 44005, Shanghai), deploys a mock
tUSD8 + WarungPay, registers "Warung Bu Sari", issues two invoices, and runs
the agent three times:

1. **Negative test** — agent told to expect "Warung Bu Siti" → CoP mismatch →
   **refuses**, invoice stays open.
2. **Gasless payment** — correct name → EIP-3009 signature → relayer submits →
   invoice paid, balances checked to the cent.
3. **Standard payment** — second invoice paid with approve + pay.

Expected ending: `LOCAL DEMO: ALL CHECKS PASSED`.

### 2. Testnet demo (real tUSD8 on Aevum, chain 44005)

Generate two throwaway testnet wallets (merchant + payer) and fund them —
test tokens only, never a real wallet:

- merchant: tQDAY for gas — web faucet <https://faucet.qday.info>
- payer: tUSD8 to spend — QDay Discord `/faucet` (Verified role), or the web faucet

```bash
MERCHANT_KEY=0x... PAYER_KEY=0x...   # put them in a local .env, never commit it
npm run compile
node scripts/deploy.mjs --rpc https://rpc-test.qday.info \
  --token 0x456569838f1d43009A91ebA4263147Afd7233483 --out deployment-testnet.json
node scripts/merchant.mjs --rpc https://rpc-test.qday.info --contract <address> \
  --name "Warung Bu Sari" --amount 3.75 --memo "Nasi ayam geprek + es teh"
PAYER_KEY=0x... RELAYER_KEY=0x... node agent/agent.mjs \
  --rpc https://rpc-test.qday.info --contract <address> \
  --token 0x456569838f1d43009A91ebA4263147Afd7233483 \
  --invoice 0 --expect-name "Warung Bu Sari" --mode gasless
```

Or run the whole testnet sequence (deploy → register → invoice → agent pay →
verify) with `npm run demo:testnet` after setting `MERCHANT_KEY`/`PAYER_KEY`.

### 3. Dashboard

```bash
WARUNGPAY_ADDRESS=<address> npm run web     # http://127.0.0.1:4020
# or: docker build -t warungpay . && docker run -p 4020:4020 -e WARUNGPAY_ADDRESS=<address> warungpay
```

The dashboard shows a CoP checker (the same check the agent runs) and the
live invoice board read from chain.

## Aevum integration evidence

- Network: QDay Aevum Testnet, chain ID **44005**, RPC `https://rpc-test.qday.info`
- Token: tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (EIP-3009 + EIP-2612 live; EIP-712 domain `tUSD8` / `2`)
- WarungPay contract: *(address + explorer link added at deployment)*
- Deployment tx: *(added at deployment)*
- Gasless payment tx (invoice #0, 3.75 tUSD8): *(added at deployment)*
- Transactions use legacy (type 0) format and Shanghai-compiled bytecode, per Aevum's network rules. Contract source verification on the explorer isn't available yet, so the deployed bytecode comes from exactly this repository — build it with `npm run compile` and compare.

## Tech

Solidity 0.8.26 (Shanghai) · viem · solc-js · zero-dependency Node dashboard ·
ganache for the local Aevum mirror. No Foundry required.

## Credit & license

Original code written for this challenge. Network parameters, the EIP-3009
flow shape and Aevum's quirks (Shanghai EVM, legacy txs, 1,000-block log
limit) follow the official QDay Aevum starter-kit documentation
(MIT, © QDay) — <https://github.com/qday-io/aevum-starter-kit>.

This project is MIT licensed — see [LICENSE](LICENSE).
