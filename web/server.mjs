// WarungPay dashboard — a zero-dependency Node server.
// Serves one page: a Confirmation-of-Payee checker and a live invoice board.
// The page reads straight from Aevum testnet with plain JSON-RPC (the RPC is
// HTTPS and read-open), so this server only injects the contract config.
//
// Env: RPC_URL (default https://rpc-test.qday.info), WARUNGPAY_ADDRESS,
//      PORT (default 4020)
import { createServer } from "node:http";

const RPC = process.env.RPC_URL || "https://rpc-test.qday.info";
const CONTRACT = (process.env.WARUNGPAY_ADDRESS || "").toLowerCase();
const PORT = Number(process.env.PORT || 4020);
const EXPLORER = "https://explorer-test.qday.info";

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WarungPay — agent-payable invoices with Confirmation of Payee</title>
<style>
 body{font-family:system-ui,sans-serif;margin:0;background:#0f1419;color:#e6e6e6}
 header{padding:20px 24px;background:#16202a;border-bottom:3px solid #f5a623}
 h1{margin:0;font-size:22px} h1 span{color:#f5a623}
 .wrap{max-width:880px;margin:0 auto;padding:20px 24px}
 .card{background:#16202a;border:1px solid #2a3a48;border-radius:10px;padding:16px 18px;margin:14px 0}
 label{font-size:13px;color:#9fb3c8} input{width:100%;padding:9px;margin:6px 0 10px;background:#0f1419;border:1px solid #2a3a48;border-radius:6px;color:#e6e6e6;box-sizing:border-box}
 button{background:#f5a623;border:0;padding:9px 16px;border-radius:6px;font-weight:600;cursor:pointer}
 .ok{color:#4ade80;font-weight:700}.bad{color:#f87171;font-weight:700}.muted{color:#9fb3c8;font-size:13px}
 table{width:100%;border-collapse:collapse;font-size:14px} td,th{padding:7px 6px;border-bottom:1px solid #2a3a48;text-align:left}
 a{color:#f5a623} code{font-size:12px}
</style></head><body>
<header><h1>Warung<span>Pay</span></h1><div class="muted">Agent-payable F&amp;B invoices with Confirmation of Payee · QDay Aevum Testnet (44005)</div></header>
<div class="wrap">
 <div class="card"><h3>Confirmation of Payee checker</h3>
  <label>Payee wallet address</label><input id="addr" placeholder="0x...">
  <label>Name you expect to pay</label><input id="name" placeholder="Warung Bu Sari">
  <button onclick="check()">Verify payee</button>
  <p id="cop"></p>
  <p class="muted">This is the exact check the payer agent runs before signing anything. A mismatch means the agent refuses to pay.</p>
 </div>
 <div class="card"><h3>Invoice board</h3><div id="board" class="muted">Loading invoices from chain…</div></div>
 <div class="card muted" id="meta"></div>
</div>
<script>
const CFG = { rpc: "${RPC}", contract: "${CONTRACT}", explorer: "${EXPLORER}" };
async function rpc(m,p){const r=await fetch(CFG.rpc,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:m,params:p})});const j=await r.json();if(j.error)throw new Error(j.error.message);return j.result;}
// --- tiny keccak-256 (for function selectors) ---
function keccak256(ascii){
  const K=[0x0000000000000001n,0x0000000000008082n,0x800000000000808an,0x8000000080008000n,0x000000000000808bn,0x0000000080000001n,0x8000000080008081n,0x8000000000008009n,0x000000000000008an,0x0000000000000088n,0x0000000080008009n,0x000000008000000an,0x000000008000808bn,0x800000000000008bn,0x8000000000008089n,0x8000000000008003n,0x8000000000008002n,0x8000000000000080n,0x000000000000800an,0x800000008000000an,0x8000000080008081n,0x8000000000008080n,0x0000000080000001n,0x8000000080008008n];
  const R=[[0,36,3,41,18],[1,44,10,45,2],[62,6,43,15,61],[28,55,25,21,56],[27,20,39,8,14]];
  const M=(1n<<64n)-1n, rot=(x,n)=>((x<<BigInt(n))|(x>>BigInt(64-n)))&M;
  const bytes=[...new TextEncoder().encode(ascii)]; const rate=136;
  // pad10*1: append 0x01, zero-fill to a whole number of blocks, then set the
  // top bit of the final byte (merges into 0x81 when the message ends exactly
  // one byte short of a block boundary).
  bytes.push(0x01); while(bytes.length%rate!==0)bytes.push(0); bytes[bytes.length-1]|=0x80;
  const S=new Array(25).fill(0n);
  for(let off=0;off<bytes.length;off+=rate){
    for(let i=0;i<rate/8;i++){let v=0n;for(let j=7;j>=0;j--)v=(v<<8n)|BigInt(bytes[off+i*8+j]);S[i]^=v;}
    for(let rnd=0;rnd<24;rnd++){
      const C=[],D=[];for(let x=0;x<5;x++)C[x]=S[x]^S[x+5]^S[x+10]^S[x+15]^S[x+20];
      for(let x=0;x<5;x++)D[x]=C[(x+4)%5]^rot(C[(x+1)%5],1);
      for(let x=0;x<5;x++)for(let y=0;y<5;y++)S[x+5*y]^=D[x];
      const B=new Array(25).fill(0n);
      for(let x=0;x<5;x++)for(let y=0;y<5;y++)B[y+5*((2*x+3*y)%5)]=rot(S[x+5*y],R[x][y]);
      for(let x=0;x<5;x++)for(let y=0;y<5;y++)S[x+5*y]=B[x+5*y]^((~B[(x+1)%5+5*y])&B[(x+2)%5+5*y]);
      S[0]^=K[rnd];
    }
  }
  let out="";for(let i=0;i<4;i++){let v=S[i];for(let j=0;j<8;j++){out+=Number(v&255n).toString(16).padStart(2,"0");v>>=8n;}}
  return out;
}
const sel=(sig)=>"0x"+keccak256(sig).slice(0,8);
const word=(h,i)=>h.slice(2+i*64,2+(i+1)*64);
const asAddr=(w)=>"0x"+w.slice(24);
const asUint=(w)=>BigInt("0x"+w);
function encTail(s){const b=[...new TextEncoder().encode(s)];return b.length.toString(16).padStart(64,"0")+b.map(x=>x.toString(16).padStart(2,"0")).join("").padEnd(Math.ceil(b.length/32)*64||64,"0");}
function decStrAt(hex,absOff){const len=Number(asUint(word(hex,absOff/32)));if(len===0)return "";const data=hex.slice(2+absOff*2+64,2+absOff*2+64+len*2);return new TextDecoder().decode(Uint8Array.from(data.match(/../g).map(x=>parseInt(x,16))));}
function decStr(hex,offWord){return decStrAt(hex,Number(asUint(word(hex,offWord))));}
async function call(data){return rpc("eth_call",[{to:CFG.contract,data},"latest"]);}
async function check(){
  const a=document.getElementById("addr").value.trim(), n=document.getElementById("name").value;
  const out=document.getElementById("cop");
  try{
    const reg=await call(sel("payeeNameOf(address)")+"000000000000000000000000"+a.slice(2).toLowerCase());
    const registered=decStr(reg,0);
    const data=sel("verifyPayee(address,string)")+"000000000000000000000000"+a.slice(2).toLowerCase()
      +"0000000000000000000000000000000000000000000000000000000000000040"+encTail(n);
    const res=await call(data);
    const match=asUint(word(res,0))===1n;
    out.innerHTML=match?'<span class="ok">MATCH</span> — registered name: "'+registered+'"'
      :'<span class="bad">MISMATCH</span> — registered name: "'+(registered||"(not registered)")+'" · expected: "'+n+'"';
  }catch(e){out.textContent="Error: "+e.message;}
}
async function board(){
  const el=document.getElementById("board");
  try{
    const cnt=Number(asUint(word(await call(sel("invoiceCount()")),0)));
    let rows="";
    for(let i=0;i<cnt;i++){
      const r=await call(sel("getInvoice(uint256)")+i.toString(16).padStart(64,"0"));
      // getInvoice returns a struct (a dynamic tuple): word 0 is the offset to
      // the tuple, then merchant, amount, memo offset (relative to the tuple
      // start at byte 32), status, payer, createdAt, then the memo tail.
      const merchant=asAddr(word(r,1)), amount=Number(asUint(word(r,2)))/1e6, status=Number(asUint(word(r,4)));
      const memo=decStrAt(r,32+Number(asUint(word(r,3))));
      rows+="<tr><td>#"+i+"</td><td>"+memo+"</td><td>"+amount.toFixed(2)+" tUSD8</td><td>"+["OPEN","PAID","CANCELLED"][status]+"</td><td><code>"+merchant+"</code></td></tr>";
    }
    el.innerHTML=cnt?"<table><tr><th>Invoice</th><th>Memo</th><th>Amount</th><th>Status</th><th>Merchant</th></tr>"+rows+"</table>":"No invoices yet.";
  }catch(e){el.textContent="Could not load invoices: "+e.message;}
}
document.getElementById("meta").innerHTML="Contract: <code>"+CFG.contract+"</code> · <a href='"+CFG.explorer+"/address/"+CFG.contract+"' target='_blank'>view on explorer</a> · Token: tUSD8 (Aevum testnet)";
if(CFG.contract) board(); else document.getElementById("board").textContent="Set WARUNGPAY_ADDRESS to the deployed contract.";
</script></body></html>`;

createServer((req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(PAGE);
  } else if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  } else {
    res.writeHead(404); res.end("not found");
  }
}).listen(PORT, () => console.log(`WarungPay dashboard on http://127.0.0.1:${PORT} (contract ${CONTRACT || "unset"})`));
