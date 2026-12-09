// WarungPay end-to-end on the REAL Aevum testnet (chain 44005, real tUSD8).
// Requires faucet funding first:
//   - merchant address: tQDAY for gas (web faucet https://faucet.qday.info)
//   - payer address:    tUSD8 to spend (Discord faucet: /faucet in QDay Discord)
// Exits 3 with instructions when balances are insufficient — nothing is faked.
import { spawn } from "node:child_process";
import { createPublicClient, http, formatUnits, formatEther, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadEnvFile, ERC20_ABI, TUSD8_ADDRESS, aevumTestnet, txUrl } from "./lib.mjs";

const GOAL = join(ROOT, "..", "..");
const KEYS = loadEnvFile(join(GOAL, "hidden_files", "testnet-keys.env"));
const merchant = privateKeyToAccount(KEYS.MERCHANT_KEY);
const payer = privateKeyToAccount(KEYS.PAYER_KEY);
const pub = createPublicClient({ chain: aevumTestnet, transport: http() });
const RPC = "https://rpc-test.qday.info";
const AMOUNT = parseUnits("3.75", 6);

const gas = await pub.getBalance({ address: merchant.address });
const payerGas = await pub.getBalance({ address: payer.address });
const payerUsd = await pub.readContract({ address: TUSD8_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [payer.address] });
console.log(`merchant ${merchant.address}: ${formatEther(gas)} tQDAY`);
console.log(`payer    ${payer.address}: ${formatEther(payerGas)} tQDAY, ${formatUnits(payerUsd, 6)} tUSD8`);
if (gas === 0n || payerUsd < AMOUNT) {
  console.log("\nNOT FUNDED YET — one human step is needed (faucets are CAPTCHA/Discord gated):");
  if (gas === 0n) console.log(`  1. Web faucet https://faucet.qday.info -> claim tQDAY to merchant ${merchant.address}`);
  if (payerUsd < AMOUNT) console.log(`  2. QDay Discord /faucet (or web faucet) -> claim tUSD8 to payer ${payer.address} (needs >= 3.75 tUSD8)`);
  process.exit(3);
}

const run = (file, args, env) =>
  new Promise((resolve, reject) => {
    const p = spawn("node", [file, ...args], { env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
    p.stderr.on("data", (d) => process.stderr.write(d));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${file} exit ${code}`))));
  });

const evidence = { network: "QDay Aevum Testnet", chainId: 44005, token: TUSD8_ADDRESS, merchant: merchant.address, payer: payer.address, steps: {} };

const deployOut = join(ROOT, "deployment-testnet.json");
await run(join(ROOT, "scripts", "deploy.mjs"), ["--rpc", RPC, "--token", TUSD8_ADDRESS, "--out", deployOut], { DEPLOYER_KEY: KEYS.MERCHANT_KEY });
const dep = JSON.parse(readFileSync(deployOut, "utf8"));
evidence.contract = dep.contract;
evidence.steps.deploy = { tx: dep.deployTx, url: txUrl(dep.deployTx), block: dep.deployBlock };

await run(join(ROOT, "scripts", "merchant.mjs"), ["--rpc", RPC, "--contract", dep.contract, "--name", "Warung Bu Sari", "--amount", "3.75", "--memo", "Nasi ayam geprek + es teh — meja 4"], { MERCHANT_KEY: KEYS.MERCHANT_KEY });

const before = await pub.readContract({ address: TUSD8_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [merchant.address] });
const agentOut = await run(join(ROOT, "agent", "agent.mjs"), ["--rpc", RPC, "--contract", dep.contract, "--token", TUSD8_ADDRESS, "--invoice", "0", "--expect-name", "Warung Bu Sari", "--mode", "gasless"], { PAYER_KEY: KEYS.PAYER_KEY, RELAYER_KEY: KEYS.MERCHANT_KEY });
const payTx = (agentOut.match(/relayer submitted payment: (0x[0-9a-fA-F]+)/) || [])[1];
evidence.steps.gaslessPayment = { tx: payTx, url: txUrl(payTx) };
const after = await pub.readContract({ address: TUSD8_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [merchant.address] });
evidence.merchantTusd8Delta = formatUnits(after - before, 6);
console.log(`merchant tUSD8 delta: +${evidence.merchantTusd8Delta} (expected +3.75)`);

const wpAbi = JSON.parse(readFileSync(join(ROOT, "build", "WarungPay.json"), "utf8")).abi;
const inv = await pub.readContract({ address: dep.contract, abi: wpAbi, functionName: "getInvoice", args: [0n] });
evidence.invoice0 = { merchant: inv.merchant, amount: formatUnits(inv.amount, 6), memo: inv.memo, status: inv.status, payer: inv.payer };
if (inv.status !== 1 || after - before !== AMOUNT) { console.error("VERIFICATION FAILED"); process.exit(1); }
writeFileSync(join(GOAL, "hidden_files", "testnet-evidence.json"), JSON.stringify(evidence, null, 2));
console.log("\nTESTNET FLOW VERIFIED. Evidence written to hidden_files/testnet-evidence.json");
console.log(`contract: ${dep.contract}  ${txUrl(dep.deployTx)}`);
console.log(`payment:  ${payTx}  ${txUrl(payTx)}`);
