const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const crypto=fs.readFileSync("assets/crypto.js","utf8");
const app=fs.readFileSync("assets/app.js","utf8");
const row=symbol=>({symbol,lastPrice:"10",closeTime:1700000000000});
test("invalid-symbol batch failure preserves available true tickers only",async()=>{
 const calls=[]; const ctx={FD:{fetchJSON:async url=>{calls.push(url);if(url.includes("?symbols="))throw Error("data-api.binance.vision HTTP 400");return [row("BTCUSDT"),row("ETHUSDT"),row("OTHERUSDT")]}},Set,Number};
 vm.createContext(ctx);vm.runInContext(crypto.slice(0,crypto.indexOf("FD.pages.crypto")),ctx);
 const r=await vm.runInContext("fetchCryptoTickers(['BTCUSDT','ETHUSDT','MISSINGUSDT'])",ctx);
 assert.equal(JSON.stringify(r.map(t=>t.symbol)),JSON.stringify(["BTCUSDT","ETHUSDT"]));assert.equal(calls.length,2);
});
test("unavailable provider does not retry all-market request indiscriminately",async()=>{
 let calls=0;const ctx={FD:{fetchJSON:async()=>{calls++;throw Error("data-api.binance.vision HTTP 429")}},Set,Number};
 vm.createContext(ctx);vm.runInContext(crypto.slice(0,crypto.indexOf("FD.pages.crypto")),ctx);
 await assert.rejects(vm.runInContext("fetchCryptoTickers(['BTCUSDT'])",ctx),/429/);assert.equal(calls,1);
});
test("route re-entry restores chosen symbol and timeframe before network response",async()=>{
 const nodes={"#cSym":{},"#cInt":{}};let resolve;
 const pending=new Promise(r=>resolve=r);
 const c={FD:{routeVersion:1,pages:{},fetchJSON:()=>pending,fmt:{},cls(){}},$:(s)=>nodes[s],console,Set,Number};
 vm.createContext(c);vm.runInContext(crypto,c);
 vm.runInContext("cryptoState={sym:'ETHUSDT',interval:'4h'}; el={innerHTML:''}",c);
 const run=vm.runInContext("FD.pages.crypto.render(el)",c);
 assert.equal(nodes["#cSym"].value,"ETHUSDT");assert.equal(nodes["#cInt"].value,"4h");
 c.FD.routeVersion++;resolve([row("ETHUSDT")]);await run;
});
test("zero TTL requests do not retain dead cache entries",async()=>{
 const ctx={FD:{cache:new Map()},AbortController,setTimeout,clearTimeout,Date,fetch:async()=>({ok:true,json:async()=>({ok:true})})};
 vm.createContext(ctx);vm.runInContext(app.slice(app.indexOf("async function fetchJSON"),app.indexOf("const localJSON")),ctx);
 await vm.runInContext("fetchJSON('data/quotes.json?cb=1',{ttl:0})",ctx);assert.equal(ctx.FD.cache.size,0);
 await vm.runInContext("fetchJSON('data/quotes.json?cb=2',{ttl:30000})",ctx);assert.equal(ctx.FD.cache.size,1);
});

test("third-party numeric fields and chart tooltip names are rendered as data, not HTML",async()=>{
 const inert="<b>UNTRUSTED</b>";
 const nodes=new Map(),charts=new Map();
 const node=s=>{if(!nodes.has(s))nodes.set(s,{innerHTML:"",classList:{remove(){}}});return nodes.get(s)};
 const fmt={num:String,pct:String,money:String,date:String};
 const feed=async url=>{
  if(url.includes("ticker/24hr"))return [row("BTCUSDT")];
  if(url.includes("coins/markets"))return [{market_cap_rank:inert,symbol:"BTC",name:"Bitcoin",current_price:1},{market_cap_rank:2,symbol:"ETH",name:"Ethereum",current_price:2}];
  if(url.includes("coins/categories"))return [{name:inert,market_cap:100,market_cap_change_24h:1}];
  if(url.includes("fees/recommended"))return {fastestFee:inert,halfHourFee:2,economyFee:null};
  if(url.includes("blocks/tip/height"))return 1;
  if(url.includes("mining/hashrate"))return null;
  if(url.includes("/v2/chains"))return [{name:inert,tvl:100}];
  throw Error("fixture unavailable");
 };
 const c={FD:{routeVersion:1,pages:{},fetchJSON:feed,fmt,cls:()=>"",pill:String,srcLine:()=>"",makeSortable:()=>{},timers:[],AXIS:{axisLabel:{}},echart:(el,opts)=>charts.set(el,opts)},$:node,$$:()=>[],document:{body:{classList:{contains:()=>false}}},setInterval:()=>0,console,Set,Number};
 vm.createContext(c);vm.runInContext(app.slice(app.indexOf("const esc ="),app.indexOf("const safeNewsUrl")),c);vm.runInContext(crypto,c);
 vm.runInContext("drawCryptoChart=()=>{};drawDepth=()=>{};el={innerHTML:''}",c);
 await vm.runInContext("FD.pages.crypto.render(el)",c);
 assert.match(node("#cgTable").innerHTML,/<td>—<\/td>/);
 assert.match(node("#cgTable").innerHTML,/<td>2<\/td>/);
 assert.doesNotMatch(node("#cgTable").innerHTML,/<b>UNTRUSTED<\/b>/);
 assert.match(node("#chainBox").innerHTML,/<b>— sat\/vB<\/b>/);
 assert.match(node("#chainBox").innerHTML,/<b>2 sat\/vB<\/b>/);
 assert.doesNotMatch(node("#chainBox").innerHTML,/<b>UNTRUSTED<\/b>/);
 for(const id of ["#cgCat","#tvlChart"]){
  const tooltip=charts.get(node(id)).tooltip.formatter({name:inert,value:100,data:{chg:1}});
  assert.match(tooltip,/&lt;b&gt;UNTRUSTED&lt;\/b&gt;/);
  assert.doesNotMatch(tooltip,/<b>UNTRUSTED<\/b>/);
 }
});
