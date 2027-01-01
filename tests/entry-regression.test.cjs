const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync("assets/app.js","utf8");
const cover=source.slice(source.indexOf("function initEntry(){"),source.indexOf("/* ---------- init ---------- */"));
function simulate({hash="",search="",entered=null}={}){
  const entry={hidden:true,removed:false,remove(){this.removed=true},classList:{add(){}}};
  const nodes={"#entry":entry,"#entryWeekday":{},"#entryDate":{},"#entryChips":{},"#entryCanvas":{getContext:()=>({setTransform(){}})},"#entryBtn":{}};
  const data=new Map(entered===null?[]:[["fd-entered",entered]]);
  const context={URLSearchParams,location:{hash,search},sessionStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},$:k=>nodes[k],FD:{quotes:{}},fetchJSON:()=>Promise.reject(new Error("offline test")),window:{devicePixelRatio:1,addEventListener(){}},innerWidth:390,innerHeight:844,requestAnimationFrame(){return 1},setTimeout(fn){fn()},Date,Math,Array};
  vm.createContext(context);vm.runInContext(cover+"\ninitEntry()",context);return {entry,nodes,data};
}
test("first visit shows original homepage and entering remembers session",()=>{const {entry,nodes,data}=simulate();assert.equal(entry.hidden,false);assert.equal(entry.removed,false);nodes["#entryBtn"].onclick();assert.equal(entry.removed,true);assert.equal(data.get("fd-entered"),"1");});
test("same session directly opens overview",()=>{assert.equal(simulate({entered:"1"}).entry.removed,true);});
test("cover can still be explicitly opened",()=>{assert.equal(simulate({search:"?cover=1",entered:"1"}).entry.hidden,false);});
test("direct links never show cover",()=>{assert.equal(simulate({hash:"#/crypto",search:"?cover=1"}).entry.removed,true);});
test("overview links show the cover on a new session",()=>{assert.equal(simulate({hash:"#/overview"}).entry.hidden,false);});

