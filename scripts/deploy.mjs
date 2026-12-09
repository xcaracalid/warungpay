// Deploy WarungPay. Usage:
//   DEPLOYER_KEY=0x... node scripts/deploy.mjs --rpc <url> --token <address> [--out deployment.json]
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const rpc = args.rpc || "https://rpc-test.qday.info";
const chain = defineChain({
  id: 44005, name: "QDay Aevum", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
});
const account = privateKeyToAccount(process.env.DEPLOYER_KEY);
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ account, chain, transport: http(rpc) });
const artifact = JSON.parse(readFileSync(join(ROOT, "build", "WarungPay.json"), "utf8"));
const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args: [args.token], type: "legacy" });
const receipt = await pub.waitForTransactionReceipt({ hash });
console.log(`WarungPay deployed by ${account.address}`);
console.log(`  tx:      ${hash}`);
console.log(`  address: ${receipt.contractAddress}`);
console.log(`  block:   ${receipt.blockNumber}`);
if (args.out) {
  writeFileSync(args.out, JSON.stringify({ contract: receipt.contractAddress, token: args.token, deployTx: hash, deployBlock: String(receipt.blockNumber), deployer: account.address }, null, 2));
  console.log(`  wrote ${args.out}`);
}
