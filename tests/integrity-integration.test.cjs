
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),zlib=require("node:zlib");
const app=fs.readFileSync("assets/app.js","utf8");
const bt=fs.readFileSync("assets/backtest.js","utf8");
const ctx={window:{},document:{},console,Date,Intl,Map,Number,Math};
vm.createContext(ctx);
vm.runInContext(app.slice(0,app.indexOf("/* ---------- fetch helpers ---------- */")),ctx);
vm.runInContext(bt.slice(0,bt.indexOf("/* ---------- UI ---------- */")),ctx);
const run=code=>vm.runInContext(code,ctx);
const fixture={sym:"TEST",ccy:"USD",ppy:252,dates:["2026-01-01","2026-01-02","2026-01-03","2026-01-04"],o:[100,110,200,200],c:[100,110,200,200]};
ctx.fixture=fixture;
ctx.opts={from:"2026-01-03",to:"2026-01-04",longShort:false,costBps:0,capital:1000};
test("new long does not capture overnight gap",()=>{const r=run("btRunSingle(fixture,'momentum',{lookback:1},opts)");assert.ok(Math.abs(r.m.total)<1e-12);assert.equal(r.closedCount,0);assert.equal(r.winRate,null);});
test("entry cost charged even if indicator warmed up; comparable buyhold",()=>{const r=run("btRunSingle(fixture,'momentum',{lookback:1},{...opts,costBps:10})");assert.ok(Math.abs(r.m.total+0.001)<1e-12);assert.ok(Math.abs(r.bm.total+0.001)<1e-12);});
test("exact peaks reset longest underwater period",()=>{const r=run("btMetrics(['2026-01-01','2026-01-02'],[0,0],null)");assert.equal(r.ddDur,0);assert.equal(r.mdd,0);});
test("inverse-vol window early rebalance uses preceding valid bars",()=>{const r=run("btTarget([Array(90).fill(100),Array(90).fill(100)],[Array.from({length:90},(_,i)=>i?0.01*(i%2?1:-1):0),Array.from({length:90},(_,i)=>i?0.02*(i%2?1:-1):0)],31,'invvol',{})");assert.ok(Math.abs(r[0]-2/3)<1e-12);});
test("disallow futures and yield returns",()=>{assert.throws(()=>run("btCheckSymbol('CL=F',{})"));assert.throws(()=>run("btCheckSymbol('^IRX',{})"));});
test("date duplicates and zero price rejected",()=>{assert.throws(()=>run("btValidate({...fixture,dates:['2026-01-01','2026-01-01','2026-01-03','2026-01-04']})"));assert.throws(()=>run("btValidate({...fixture,c:[100,0,200,200]})"));});
test("all 307 deployed history files are ordered, complete, and valid",()=>{
  const files=fs.readdirSync("data/history").filter(x=>x.endsWith(".json.gz"));assert.equal(files.length,307);
  let total=0;for(const f of files){const h=JSON.parse(zlib.gunzipSync(fs.readFileSync("data/history/"+f)));assert.ok(h.quality,f);const n=h.dates.length;for(const k of ["o","h","l","c","adj","v"])assert.equal(h[k].length,n,f+" "+k);for(let i=0;i<n;i++){assert.ok(i===0||h.dates[i]>h.dates[i-1],f+" "+i);const [o,hi,lo,c,a]=["o","h","l","c","adj"].map(k=>h[k][i]);assert.ok([o,hi,lo,c,a].every(Number.isFinite)&&!(o===0&&hi===0&&lo===0)&&hi+0.0001>=Math.max(o,c,lo)&&lo-0.0001<=Math.min(o,c,hi),f+" "+h.dates[i]);}assert.equal(h.quality.complete_through,h.dates.at(-1),f);total+=n;}assert.ok(total>800000);
});
test("official close agrees with matched TWSE full market report",()=>{const d=JSON.parse(fs.readFileSync("data/twse.json","utf8")),q=JSON.parse(fs.readFileSync("data/quotes.json","utf8")).quotes;const rows=new Map(d.rows.map(r=>[r.code+".TW",r]));let matched=0;for(const [sym,x] of Object.entries(q)){const r=rows.get(sym);if(r&&x.source==="TWSE official close"&&x.lastDate===d.date){assert.equal(x.price,r.close,sym);assert.equal(x.chg,r.chg,sym);matched++;}}const newer=Object.entries(q).some(([sym,x])=>rows.has(sym)&&x.lastDate>d.date);if(!newer)assert.ok(matched>=60,"verified official matched "+matched);});


test("stale async route must not overwrite the current page",async()=>{
  const nodes={"#page":{innerHTML:""},"#pageTitle":{textContent:""},"#pageSub":{textContent:""}};
  let rejectOld; const pending=new Promise((_,reject)=>rejectOld=reject);
  const sandbox={FD:{routeVersion:0,pages:{overview:{title:"old",render:()=>pending},backtest:{title:"new",render:async el=>{el.innerHTML="new result";}}}},location:{hash:"#/overview"},window:{scrollY:0,scrollTo(){}},URLSearchParams,console,disposeCharts(){},makeSortable(){},$:(s)=>nodes[s],$$:()=>[],esc:x=>x};
  vm.createContext(sandbox);vm.runInContext(app.slice(app.indexOf("async function route(keepScroll=false)"),app.indexOf('window.addEventListener("hashchange"')),sandbox);
  const old=vm.runInContext("route()",sandbox);
  sandbox.location.hash="#/backtest";await vm.runInContext("route()",sandbox);rejectOld(new Error("old route failed"));await old;
  assert.equal(nodes["#page"].innerHTML,"new result");
});
