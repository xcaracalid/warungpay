// Compile contracts with solc-js, pinned to the Shanghai EVM (Aevum has no
// Cancun opcodes). Writes build/<Contract>.json with abi + bytecode.
import solc from "solc";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const sources = {};
for (const f of ["WarungPay.sol", "MockUSD8.sol"]) {
  sources[f] = { content: readFileSync(join(ROOT, "contracts", f), "utf8") };
}
const input = {
  language: "Solidity",
  sources,
  settings: {
    evmVersion: "shanghai",
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
if (out.errors) {
  for (const e of out.errors) console.log(e.formattedMessage);
  if (out.errors.some((e) => e.severity === "error")) process.exit(1);
}
mkdirSync(join(ROOT, "build"), { recursive: true });
for (const [file, contracts] of Object.entries(out.contracts)) {
  for (const [name, c] of Object.entries(contracts)) {
    writeFileSync(join(ROOT, "build", `${name}.json`), JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2));
    console.log(`compiled ${name} (${file}) bytecode ${(c.evm.bytecode.object.length / 2).toLocaleString()} bytes`);
  }
}
console.log("solc", solc.version());
