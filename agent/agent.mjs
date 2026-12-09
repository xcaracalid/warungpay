#!/usr/bin/env node
/**
 * WarungPay payer agent — a "native AI assistant" style autonomous payer.
 *
 * Given an invoice id and the payee name the user *expects* to pay, the agent:
 *   1. reads the invoice from the WarungPay contract,
 *   2. runs Confirmation of Payee: the name registered on-chain for the
 *      invoice's merchant must match the expected name,
 *   3. checks its own tUSD8 balance,
 *   4. pays the exact invoice amount — gaslessly (EIP-3009 signature relayed
 *      by a third party) or with a classic approve + pay,
 *   5. prints the on-chain receipt.
 *
 * If the payee name does not match, the agent REFUSES to pay. That refusal is
 * the product: it stops the classic "right amount, wrong person" scam.
 *
 * Usage:
 *   PAYER_KEY=0x... RELAYER_KEY=0x... node agent/agent.mjs \
 *     --rpc https://rpc-test.qday.info --contract 0x... --token 0x... \
 *     --invoice 0 --expect-name "Warung Bu Sari" --mode gasless
 */
import { createPublicClient, createWalletClient, http, defineChain, parseSignature, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, ERC20_ABI } from "../scripts/lib.mjs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const RPC = args.rpc || "https://rpc-test.qday.info";
const CONTRACT = args.contract;
const TOKEN = args.token;
const INVOICE_ID = BigInt(args.invoice ?? "0");
const EXPECTED = args["expect-name"];
const MODE = args.mode || "gasless";
if (!CONTRACT || !TOKEN || !EXPECTED) {
  console.error("required: --contract --token --expect-name [--invoice N] [--mode gasless|standard] [--rpc URL]");
  process.exit(64);
}
const payerKey = process.env.PAYER_KEY;
const relayerKey = process.env.RELAYER_KEY || payerKey;
if (!payerKey) { console.error("PAYER_KEY env required"); process.exit(64); }

const warungAbi = JSON.parse(readFileSync(join(ROOT, "build", "WarungPay.json"), "utf8")).abi;
const chain = defineChain({
  id: 44005, name: "QDay Aevum", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const pub = createPublicClient({ chain, transport: http(RPC) });
const payer = privateKeyToAccount(payerKey);
const log = (...a) => console.log("[agent]", ...a);

log(`payer wallet ${payer.address}`);
const inv = await pub.readContract({ address: CONTRACT, abi: warungAbi, functionName: "getInvoice", args: [INVOICE_ID] });
log(`invoice #${INVOICE_ID}: merchant=${inv.merchant} amount=${formatUnits(inv.amount, 6)} tUSD8 memo="${inv.memo}" status=${inv.status}`);
if (inv.status !== 0) { log("REFUSED: invoice is not open."); process.exit(2); }

// --- Confirmation of Payee -------------------------------------------------
const registered = await pub.readContract({ address: CONTRACT, abi: warungAbi, functionName: "payeeNameOf", args: [inv.merchant] });
const exact = await pub.readContract({ address: CONTRACT, abi: warungAbi, functionName: "verifyPayee", args: [inv.merchant, EXPECTED] });
log(`CoP check: expected "${EXPECTED}" vs registered "${registered}" -> ${exact ? "MATCH" : "MISMATCH"}`);
if (!exact) {
  const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
  if (norm(registered) === norm(EXPECTED)) log("names match only after case/space normalisation — treated as NO match (strict CoP).");
  log("REFUSED: payee name does not match. No payment signed.");
  process.exit(2);
}

const balance = await pub.readContract({ address: TOKEN, abi: ERC20_ABI, functionName: "balanceOf", args: [payer.address] });
log(`balance ${formatUnits(balance, 6)} tUSD8`);
if (balance < inv.amount) { log("REFUSED: insufficient tUSD8 balance."); process.exit(2); }

let hash;
if (MODE === "gasless") {
  const nonce = await pub.readContract({ address: CONTRACT, abi: warungAbi, functionName: "authorizationNonce", args: [INVOICE_ID] });
  const now = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(now - 60), validBefore = BigInt(now + 3600);
  const signature = await payer.signTypedData({
    domain: { name: "tUSD8", version: "2", chainId: 44005, verifyingContract: TOKEN },
    types: {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "ReceiveWithAuthorization",
    message: { from: payer.address, to: CONTRACT, value: inv.amount, validAfter, validBefore, nonce },
  });
  const { v, r, s, yParity } = parseSignature(signature);
  log("signed EIP-3009 ReceiveWithAuthorization (off-chain, no gas, no approval tx)");
  const relayer = createWalletClient({ account: privateKeyToAccount(relayerKey), chain, transport: http(RPC) });
  hash = await relayer.writeContract({
    address: CONTRACT, abi: warungAbi, functionName: "payInvoiceWithAuthorization",
    args: [INVOICE_ID, payer.address, validAfter, validBefore, v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s],
    type: "legacy",
  });
  log(`relayer submitted payment: ${hash}`);
} else {
  const wallet = createWalletClient({ account: payer, chain, transport: http(RPC) });
  const approveHash = await wallet.writeContract({ address: TOKEN, abi: ERC20_ABI, functionName: "approve", args: [CONTRACT, inv.amount], type: "legacy" });
  await pub.waitForTransactionReceipt({ hash: approveHash });
  log(`approved WarungPay for ${formatUnits(inv.amount, 6)} tUSD8: ${approveHash}`);
  hash = await wallet.writeContract({ address: CONTRACT, abi: warungAbi, functionName: "payInvoice", args: [INVOICE_ID], type: "legacy" });
  log(`paid invoice: ${hash}`);
}

const receipt = await pub.waitForTransactionReceipt({ hash });
const after = await pub.readContract({ address: CONTRACT, abi: warungAbi, functionName: "getInvoice", args: [INVOICE_ID] });
log(`receipt: status=${receipt.status} block=${receipt.blockNumber}; invoice status now ${after.status} (1 = PAID), payer recorded ${after.payer}`);
if (after.status !== 1) { log("ERROR: invoice not marked paid"); process.exit(1); }
log(`PAID ${formatUnits(inv.amount, 6)} tUSD8 to "${registered}" (${inv.merchant})`);
