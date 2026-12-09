// Probe Aevum testnet + tUSD8: metadata and any public faucet/mint surface.
import { createPublicClient, http, defineChain, keccak256, toHex, encodeFunctionData } from "viem";

const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
});
const client = createPublicClient({ chain: aevum, transport: http() });
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const erc20 = [
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
];
console.log("block:", await client.getBlockNumber());
for (const fn of ["name", "symbol", "decimals", "totalSupply"]) {
  console.log(fn, "=", String(await client.readContract({ address: TUSD8, abi: erc20, functionName: fn })));
}
// Candidate public funding functions: simulate eth_call for each selector.
const probeAddr = "0x000000000000000000000000000000000000dEaD";
const candidates = ["faucet()", "faucet(address)", "drip()", "claim()", "mint(uint256)", "mint(address,uint256)", "getTokens()", "requestTokens()", "withdraw(uint256)"];
for (const sig of candidates) {
  const sel = keccak256(toHex(sig)).slice(0, 10);
  let data = sel;
  if (sig === "mint(address,uint256)" || sig === "faucet(address)")
    data = sel + "000000000000000000000000" + probeAddr.slice(2).toLowerCase() + "00000000000000000000000000000000000000000000000000000000000f4240";
  if (sig === "mint(uint256)" || sig === "withdraw(uint256)")
    data = sel + "00000000000000000000000000000000000000000000000000000000000f4240";
  try {
    const r = await client.call({ account: probeAddr, to: TUSD8, data });
    console.log(sig, "-> CALL OK", r.data);
  } catch (e) {
    console.log(sig, "-> revert:", (e.shortMessage || e.message || "").slice(0, 110));
  }
}
// Does the token expose DOMAIN_SEPARATOR (EIP-3009/2612 live)?
try {
  const ds = await client.call({ to: TUSD8, data: keccak256(toHex("DOMAIN_SEPARATOR()")).slice(0, 10) });
  console.log("DOMAIN_SEPARATOR:", ds.data);
} catch (e) { console.log("DOMAIN_SEPARATOR revert"); }
