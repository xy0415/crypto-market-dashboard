
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync("assets/app.js","utf8"),ctx={window:{},document:{},console,Intl,Date,Map,Number,Math};
vm.createContext(ctx);vm.runInContext(source.slice(0,source.indexOf("/* ---------- fetch helpers ---------- */")),ctx);
const {fxReturn,yearOverYear,cleanHistory,quoteStatus}=ctx.window.FD;
test("inverse currency, missing, invalid",()=>{assert.ok(Math.abs(fxReturn(10,true)+9.09090909)<1e-6);assert.equal(fxReturn(null,true),null);assert.equal(fxReturn(-100,true),null);assert.equal(fxReturn(3,false),3);});
test("YoY uses actual month, missing month not a guessed observation",()=>{const r=yearOverYear(["2024-01-01","2024-03-01","2025-01-01","2025-02-01","2025-03-01"],[100,120,110,112,132]);assert.deepEqual(JSON.parse(JSON.stringify(r)),{dates:["2025-01-01","2025-03-01"],values:[10,10]});});
test("history invalid OHLC, incomplete, duplicate and null adjustment",()=>{const r=cleanHistory({updated_at:"2026-12-31T03:03:00Z",dates:["2024-01-01","2024-01-02","2024-01-02","2024-01-03","2024-01-04","2026-12-31"],o:[30,31,32,30,30,32],h:[31,32,33,31,31,33],l:[29,30,31,29,29,31],c:[30,31,32,3.67,30,32],adj:[30,31,32,3.67,null,32],v:[1,2,3,4,5,6]},{cat:"tw"});assert.equal(r.c.length,2);assert.equal(r.c[1],32);assert.equal(r.quality.rejected,3);assert.equal(r.quality.incomplete,1);});
test("legacy close not presented as live",()=>{assert.match(quoteStatus({session:"historical",lastDate:"2026-12-17",price:100},{cat:"futures"}),/歷史末值/);assert.match(quoteStatus({price:100,time:Date.parse("2026-12-31T02:43:00Z")/1000,lastDate:"2026-12-31"},{cat:"tw"},Date.parse("2026-12-31T07:00:00Z")),/收盤待更新/);});
test("verified official final",()=>{assert.match(quoteStatus({price:38835.27,time:Date.parse("2026-12-31T05:30:00Z")/1000,lastDate:"2026-12-31",session:"closed",source:"TWSE official close"},{cat:"tw"},Date.parse("2026-12-31T07:00:00Z")),/收盤 · TWSE/);});
