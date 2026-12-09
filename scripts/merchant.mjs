// Merchant side: register the payee name and issue an invoice.
//   MERCHANT_KEY=0x... node scripts/merchant.mjs --rpc <url> --contract 0x... \
//     --name "Warung Bu Sari" --amount 3.75 --memo "Nasi ayam geprek + es teh"
import { createPublicClient, createWalletClient, http, defineChain, parseUnits, decodeEventLog } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const rpc = args.rpc || "https://rpc-test.qday.info";
const chain = defineChain({
  id: 44005, name: "QDay Aevum", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
});
const account = privateKeyToAccount(process.env.MERCHANT_KEY);
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ account, chain, transport: http(rpc) });
const abi = JSON.parse(readFileSync(join(ROOT, "build", "WarungPay.json"), "utf8")).abi;
const contract = args.contract;

const registered = await pub.readContract({ address: contract, abi, functionName: "isRegisteredPayee", args: [account.address] });
if (!registered || args.name) {
  const h = await wallet.writeContract({ address: contract, abi, functionName: "registerPayee", args: [args.name || "Warung Bu Sari"], type: "legacy" });
  await pub.waitForTransactionReceipt({ hash: h });
  console.log(`registered payee "${args.name || "Warung Bu Sari"}" for ${account.address}: ${h}`);
}
const amount = parseUnits(args.amount || "3.75", 6);
const hash = await wallet.writeContract({ address: contract, abi, functionName: "createInvoice", args: [amount, args.memo || "Warung invoice"], type: "legacy" });
const receipt = await pub.waitForTransactionReceipt({ hash });
let invoiceId = null;
for (const l of receipt.logs) {
  try {
    const d = decodeEventLog({ abi, data: l.data, topics: l.topics });
    if (d.eventName === "InvoiceCreated") invoiceId = d.args.invoiceId;
  } catch { /* not ours */ }
}
console.log(`invoice created: id=${invoiceId} amount=${args.amount || "3.75"} tUSD8 tx=${hash}`);
