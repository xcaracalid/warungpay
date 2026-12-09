// Full WarungPay flow on a LOCAL mirror of Aevum (ganache, chain 44005,
// Shanghai) with MockUSD8 — proves the logic end-to-end, including the
// agent's Confirmation-of-Payee refusal, before any testnet funds are used.
import ganache from "ganache";
import { spawn } from "node:child_process";
import { createPublicClient, createWalletClient, http, parseUnits, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, HERE, loadEnvFile, ERC20_ABI, localChain } from "./lib.mjs";

const KEYS = loadEnvFile(join(ROOT, "..", "..", "hidden_files", "testnet-keys.env"));
const merchant = privateKeyToAccount(KEYS.MERCHANT_KEY);
const payer = privateKeyToAccount(KEYS.PAYER_KEY);

const server = ganache.server({
  chain: { chainId: 44005, hardfork: "shanghai" },
  wallet: {
    accounts: [
      { secretKey: KEYS.MERCHANT_KEY, balance: "0x56BC75E2D63100000" }, // 100 native
      { secretKey: KEYS.PAYER_KEY, balance: "0x56BC75E2D63100000" },
    ],
  },
  logging: { quiet: true },
});
await server.listen(8545);
const RPC = "http://127.0.0.1:8545";
const pub = createPublicClient({ chain: localChain, transport: http(RPC) });
const mw = createWalletClient({ account: merchant, chain: localChain, transport: http(RPC) });
const results = { steps: [] };
const note = (k, v) => { results.steps.push({ [k]: v }); console.log(`${k}: ${v}`); };

async function deploy(name, deployerWallet, args) {
  const a = JSON.parse(readFileSync(join(ROOT, "build", `${name}.json`), "utf8"));
  const hash = await deployerWallet.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  const rc = await pub.waitForTransactionReceipt({ hash });
  return { address: rc.contractAddress, hash, abi: a.abi };
}

try {
  const mock = await deploy("MockUSD8", mw, [parseUnits("1000", 6)]);
  note("deploy MockUSD8", `${mock.address} tx=${mock.hash}`);
  const mintHash = await mw.writeContract({ address: mock.address, abi: mock.abi, functionName: "mint", args: [payer.address, parseUnits("100", 6)] });
  await pub.waitForTransactionReceipt({ hash: mintHash });
  note("fund payer", `100 tUSD8 (mock) tx=${mintHash}`);

  const wp = await deploy("WarungPay", mw, [mock.address]);
  note("deploy WarungPay", `${wp.address} tx=${wp.hash}`);

  const regHash = await mw.writeContract({ address: wp.address, abi: wp.abi, functionName: "registerPayee", args: ["Warung Bu Sari"] });
  await pub.waitForTransactionReceipt({ hash: regHash });
  note("register payee", `"Warung Bu Sari" tx=${regHash}`);

  const invHash = await mw.writeContract({ address: wp.address, abi: wp.abi, functionName: "createInvoice", args: [parseUnits("3.75", 6), "Nasi ayam geprek + es teh — meja 4"] });
  const invRc = await pub.waitForTransactionReceipt({ hash: invHash });
  note("create invoice #0", `3.75 tUSD8 tx=${invHash} block=${invRc.blockNumber}`);

  const runAgent = (extra) =>
    new Promise((resolve) => {
      const env = { ...process.env, PAYER_KEY: KEYS.PAYER_KEY, RELAYER_KEY: KEYS.MERCHANT_KEY };
      const p = spawn("node", [join(ROOT, "agent", "agent.mjs"), "--rpc", RPC, "--contract", wp.address, "--token", mock.address, ...extra], { env });
      let out = "";
      p.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
      p.stderr.on("data", (d) => process.stderr.write(d));
      p.on("close", (code) => resolve({ code, out }));
    });

  console.log("\n--- negative test: wrong payee name must be refused ---");
  const bad = await runAgent(["--invoice", "0", "--expect-name", "Warung Bu Siti", "--mode", "gasless"]);
  note("CoP refusal test", bad.code === 2 ? "PASS (agent refused, exit 2)" : `FAIL (exit ${bad.code})`);

  console.log("\n--- happy path: gasless agent payment ---");
  const good = await runAgent(["--invoice", "0", "--expect-name", "Warung Bu Sari", "--mode", "gasless"]);
  note("gasless payment test", good.code === 0 ? "PASS" : `FAIL (exit ${good.code})`);
  const payTx = (good.out.match(/relayer submitted payment: (0x[0-9a-fA-F]+)/) || [])[1];
  if (payTx) note("gasless payment tx", payTx);

  console.log("\n--- second invoice, standard approve+pay mode ---");
  const inv2 = await mw.writeContract({ address: wp.address, abi: wp.abi, functionName: "createInvoice", args: [parseUnits("2.50", 6), "Soto ayam + teh manis — meja 7"] });
  await pub.waitForTransactionReceipt({ hash: inv2 });
  note("create invoice #1", `2.50 tUSD8 tx=${inv2}`);
  const std = await runAgent(["--invoice", "1", "--expect-name", "Warung Bu Sari", "--mode", "standard"]);
  note("standard payment test", std.code === 0 ? "PASS" : `FAIL (exit ${std.code})`);

  const mBal = await pub.readContract({ address: mock.address, abi: ERC20_ABI, functionName: "balanceOf", args: [merchant.address] });
  const pBal = await pub.readContract({ address: mock.address, abi: ERC20_ABI, functionName: "balanceOf", args: [payer.address] });
  note("final balances", `merchant=${formatUnits(mBal, 6)} tUSD8 (started 1000, +3.75 +2.50 expected = 1006.25) payer=${formatUnits(pBal, 6)} (started 100, expected 93.75)`);
  const pass = bad.code === 2 && good.code === 0 && std.code === 0 && mBal === parseUnits("1006.25", 6) && pBal === parseUnits("93.75", 6);
  console.log(`\nLOCAL DEMO: ${pass ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"}`);
  results.verdict = pass ? "pass" : "fail";
  results.contracts = { mockUSD8: mock.address, warungPay: wp.address };
} finally {
  await server.close();
}
