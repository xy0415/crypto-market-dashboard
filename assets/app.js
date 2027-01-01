/* AI Finance Dashboard core */
"use strict";
const FD = window.FD = {
  universe: [], bySym: {}, quotes: {}, quotesAt: null,
  cache: new Map(), charts: [], pages: {}, timers: [], routeVersion:0,
};
const $ = (s, el=document) => el.querySelector(s) || document.createElement("div"); /* dummy fallback: async writes after page switch must not crash */
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

const safeNewsUrl = value => {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return null;
  try {
    const u = new URL(value);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : null;
  } catch { return null; }
};

/* ---------- formatting ---------- */
const fmt = FD.fmt = {
  num(x, d=2){ if(x==null||!isFinite(x)) return "—";
    const a=Math.abs(x);
    if(a>=10000) return x.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
    if(a>=100) return x.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
    if(a>=1) return x.toFixed(d);
    if(a>=0.01) return x.toFixed(4);
    return x.toPrecision(3); },
  pct(x, d=2){ if(x==null||!isFinite(x)) return "—"; return (x>0?"+":"")+x.toFixed(d)+"%"; },
  money(x){ if(x==null||!isFinite(x)) return "—"; const a=Math.abs(x);
    if(a>=1e12) return "$"+(x/1e12).toFixed(2)+"兆";
    if(a>=1e8) return "$"+(x/1e8).toFixed(1)+"億";
    if(a>=1e6) return "$"+(x/1e6).toFixed(1)+"M";
    if(a>=1e3) return "$"+(x/1e3).toFixed(1)+"K";
    return "$"+x.toFixed(2); },
  vol(x){ if(x==null||!isFinite(x)) return "—"; const a=Math.abs(x);
    if(a>=1e8) return (x/1e8).toFixed(2)+"億"; if(a>=1e4) return (x/1e4).toFixed(1)+"萬";
    return Math.round(x).toLocaleString(); },
  date(ts){ if(!ts) return "—"; const d=new Date(ts);
    return d.toLocaleString("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}); },
  ago(ts){ if(!ts) return ""; const s=(Date.now()-new Date(ts))/1000;
    if(s<90) return "剛剛"; if(s<3600) return Math.round(s/60)+" 分鐘前";
    if(s<86400) return (s/3600).toFixed(1)+" 小時前"; return (s/86400).toFixed(1)+" 天前"; },
};
const cls = x => x==null||!isFinite(x)||x===0 ? "flat" : (x>0?"up":"down");
FD.cls = cls;
const pill = x => `<span class="pill ${cls(x)}">${fmt.pct(x)}</span>`;
FD.pill = pill;
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.classList.add("show");
  clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove("show"),3200); }
FD.toast = toast;


function snapshotWarning(ts,now=Date.now()){return !ts||now-Date.parse(ts)>90*60000?" · 更新延遲":"";}
function quoteStatus(q,row,now=Date.now()){
  if(q?.session==="historical"&&q.price!=null)return (q.lastDate||"日期不明")+" 歷史末值（非即時報價）";
  if(!q||!q.time||q.price==null) return "報價缺失";
  const age=now-q.time*1000;
  const twDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
  const t=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(now);
  const waiting=row?.cat==="tw"&&t>="13:30"&&q.session!=="closed"&&q.lastDate===twDate;
  const status=q.session==="closed"?(age>72*3600000?"舊收盤":"收盤"):waiting?"收盤待更新":age>90*60000?"舊快照":"行情快照";
  return fmt.date(q.time*1000)+" "+status+(q.source==="TWSE official close"?" · TWSE":"");
}
function fxReturn(p,inverse){if(p==null||!Number.isFinite(p)||p<=-100)return null;return inverse?(1/(1+p/100)-1)*100:p;}
function yearOverYear(dates,values){
  const m=new Map(dates.map((d,i)=>[d.slice(0,7),values[i]])),out={dates:[],values:[]};
  dates.forEach((d,i)=>{const p=m.get(String(+d.slice(0,4)-1)+d.slice(4,7)),v=values[i];if(Number.isFinite(v)&&Number.isFinite(p)&&p!==0){out.dates.push(d);out.values.push(+((v/p-1)*100).toFixed(2));}});
  return out;
}
function cleanHistory(data,row,now=Date.now()){
  const fields=["dates","o","h","l","c","adj","v"];
  if(!fields.every(k=>Array.isArray(data[k])&&data[k].length===data.dates.length))throw Error("歷史資料欄位長度不一致");
  const out={...data,...Object.fromEntries(fields.map(k=>[k,[]]))};
  const quality={rejected:0,incomplete:0,...data.quality};
  const zone=row?.cat==="tw"?"Asia/Taipei":row?.cat==="us"||row?.cat==="bonds"?"America/New_York":"UTC";
  const day=ts=>new Intl.DateTimeFormat("sv-SE",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).format(ts);
  const legacyCut=day(Number.isFinite(Date.parse(data.updated_at))?Date.parse(data.updated_at):now);
  const last=new Map();
  for(let i=0;i<data.dates.length;i++){
    const d=data.dates[i],o=data.o[i],h=data.h[i],l=data.l[i],c=data.c[i],a=data.adj[i];
    if(!data.quality?.complete_through&&d>=legacyCut){quality.incomplete++;continue;}
    if(data.quality?.complete_through&&d>data.quality.complete_through){quality.incomplete++;continue;}
    if(![o,h,l,c,a].every(Number.isFinite)||!/^\d{4}-\d{2}-\d{2}$/.test(d)||o===0&&h===0&&l===0){quality.rejected++;continue;}
    const eps=Math.max(Math.abs(o),Math.abs(h),Math.abs(l),Math.abs(c),1)*1e-7+0.0001;
    if(h+eps<Math.max(o,c,l)||l-eps>Math.min(o,c,h)){quality.rejected++;continue;}
    if(last.has(d))quality.rejected++;
    last.set(d,i);
  }
  for(const d of [...last.keys()].sort()){const i=last.get(d);fields.forEach(k=>out[k].push(data[k][i]));}
  if(out.dates.length<2)throw Error("有效已完成歷史資料不足");
  out.quality={...quality,complete_through:out.dates.at(-1)};return out;
}
FD.cleanHistory=cleanHistory;FD.quoteStatus=quoteStatus;FD.fxReturn=fxReturn;FD.yearOverYear=yearOverYear;

/* ---------- fetch helpers ---------- */
async function fetchJSON(url, opts={}){
  const key = url + (opts.body||"");
  const ttl = opts.ttl ?? 60000;
  const hit = FD.cache.get(key);
  if(hit && Date.now()-hit.at < ttl) return hit.data;
  const ctrl = new AbortController();
  const to = setTimeout(()=>ctrl.abort(), opts.timeout||15000);
  try{
    const r = await fetch(url, {signal:ctrl.signal, method:opts.method||"GET",
      headers:opts.headers, body:opts.body, cache:"no-store"});
    if(!r.ok) throw new Error(url.split("/")[2]+" HTTP "+r.status);
    const data = opts.text ? await r.text() : await r.json();
    if(ttl>0) FD.cache.set(key,{at:Date.now(),data});
    return data;
  } finally { clearTimeout(to); }
}
FD.fetchJSON = fetchJSON;
const localJSON = name => fetchJSON("data/"+name, {ttl:300000});
FD.localJSON = localJSON;

async function loadHistory(sym){
  const row = FD.bySym[sym];
  if(!row) throw new Error("未知標的 "+sym);
  const key = "hist:"+sym;
  const hit=FD.cache.get(key); if(hit && Date.now()-hit.at<300000) return hit.data;
  const r = await fetch(`data/history/${row.slug}.json.gz`,{cache:"no-store"});
  if(!r.ok) throw new Error("歷史資料載入失敗 HTTP "+r.status);
  const stream = r.body.pipeThrough(new DecompressionStream("gzip"));
  const data = cleanHistory(await new Response(stream).json(),row);
  FD.cache.set(key,{at:Date.now(),data});
  return data;
}
FD.loadHistory = loadHistory;

/* ---------- indicators ---------- */
const IND = FD.IND = {
  sma(a,n){ const out=Array(a.length).fill(null); let s=0;
    for(let i=0;i<a.length;i++){ s+=a[i]; if(i>=n) s-=a[i-n];
      if(i>=n-1) out[i]=s/n; } return out; },
  ema(a,n){ const k=2/(n+1), out=Array(a.length).fill(null); let e=a[0];
    for(let i=0;i<a.length;i++){ e = i? a[i]*k+e*(1-k) : a[0]; if(i>=n-1) out[i]=e; } return out; },
  rsi(a,n=14){ const out=Array(a.length).fill(null); let g=0,l=0;
    for(let i=1;i<a.length;i++){ const d=a[i]-a[i-1];
      if(i<=n){ g+=Math.max(d,0)/n; l+=Math.max(-d,0)/n; }
      else { g=(g*(n-1)+Math.max(d,0))/n; l=(l*(n-1)+Math.max(-d,0))/n; }
      if(i>=n) out[i]= (g===0&&l===0)?50 : l===0?100 : 100-100/(1+g/l); } return out; },
  macd(a){ const e12=IND.ema(a,12), e26=IND.ema(a,26);
    const dif=a.map((_,i)=> e12[i]!=null&&e26[i]!=null? e12[i]-e26[i]:null);
    const valid=dif.filter(x=>x!=null); const sig0=IND.ema(valid,9);
    const sig=Array(a.length).fill(null); let j=0;
    dif.forEach((x,i)=>{ if(x!=null){ sig[i]=sig0[j++]; } });
    const hist=a.map((_,i)=> dif[i]!=null&&sig[i]!=null? dif[i]-sig[i]:null);
    return {dif,sig,hist}; },
  boll(a,n=20,k=2){ const mid=IND.sma(a,n), up=[],dn=[];
    for(let i=0;i<a.length;i++){ if(mid[i]==null){up.push(null);dn.push(null);continue;}
      let s=0; for(let j=i-n+1;j<=i;j++) s+=(a[j]-mid[i])**2;
      const sd=Math.sqrt(s/n); up.push(mid[i]+k*sd); dn.push(mid[i]-k*sd); }
    return {mid,up,dn}; },
  atr(h,l,c,n=14){ const out=Array(c.length).fill(null); let a=null;
    for(let i=1;i<c.length;i++){ const tr=Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1]));
      a = a==null? tr : (a*(n-1)+tr)/n; if(i>=n) out[i]=a; } return out; },
  returns(c){ return c.map((x,i)=> i? x/c[i-1]-1 : null); },
  vol(c,n=30){ const r=IND.returns(c).slice(-n).filter(x=>x!=null);
    if(r.length<5) return null;
    const m=r.reduce((a,b)=>a+b,0)/r.length;
    const sd=Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/(r.length-1));
    return sd*Math.sqrt(252)*100; },
  perf(c,n){ if(c.length<=n) return null; return (c[c.length-1]/c[c.length-1-n]-1)*100; },
  maxDD(c){ let peak=-Infinity,mdd=0;
    for(const x of c){ peak=Math.max(peak,x); mdd=Math.min(mdd,x/peak-1); } return mdd*100; },
};
/* rule-based composite score 0-100 (transparent formula, shown on page) */
function aiScore(c){
  if(!c || c.length<80) return null;
  const last=c[c.length-1];
  const sma50=IND.sma(c,50).at(-1), sma200=IND.sma(c,Math.min(200,c.length)).at(-1);
  const rsi=IND.rsi(c).at(-1) ?? 50;
  const mom1=IND.perf(c,21), mom3=IND.perf(c,63), mom6=IND.perf(c,126);
  const notes=[];
  if(c.length<200) notes.push(`歷史僅 ${c.length} 日，SMA200 以實際 ${c.length} 日均線計算`);
  if(mom6==null) notes.push(`近6月資料不足（歷史 ${c.length} 日），該動量分項以 0 計`);
  if(mom3==null) notes.push("近3月資料不足，該動量分項以 0 計");
  if(mom1==null) notes.push("近1月資料不足，該動量分項以 0 計");
  const vol=IND.vol(c,30)??30;
  const trend = (last>sma50?18:0) + (sma50>sma200?14:0) + (last>sma200?10:0);
  const mom = Math.max(0,Math.min(30, 15 + (mom1??0)*0.5 + (mom3??0)*0.18 + (mom6??0)*0.08));
  const rsiScore = rsi>70? 6 : rsi>55? 13 : rsi>45? 10 : rsi>30? 6 : 9;
  const volScore = vol<18? 15 : vol<30? 12 : vol<50? 8 : vol<80? 5 : 2;
  const total = Math.round(Math.max(0,Math.min(100, trend+mom+rsiScore+volScore)));
  return {total, trend:Math.round(trend), mom:Math.round(mom), rsi:Math.round(rsi),
          rsiScore, vol:Math.round(vol), volScore, mom1, mom3, mom6, notes};
}
FD.aiScore = aiScore;

/* ---------- chart helpers ---------- */
const AXIS = {axisLine:{lineStyle:{color:"#d8d9da"}},axisLabel:{color:"#767a7e",fontSize:11},
              splitLine:{lineStyle:{color:"rgba(0,0,0,.07)"}}};
FD.AXIS = AXIS;
function echart(el, option){
  if(!el?.isConnected) return null;
  if(!el || !window.echarts) return null;
  const ch = echarts.init(el, null, {renderer:"canvas"});
  ch.setOption(Object.assign({backgroundColor:"transparent",
    textStyle:{fontFamily:"inherit"}, animationDuration:700,
    tooltip:{trigger:"axis",backgroundColor:"#111214",borderColor:"#d8d9da",
             textStyle:{color:"#ffffff",fontSize:12.5}}}, option));
  FD.charts.push(ch);
  return ch;
}
FD.echart = echart;
function sparkSVG(data, w=92, h=30){
  const a=(data||[]).filter(x=>x!=null);
  if(a.length<2) return "";
  const min=Math.min(...a), max=Math.max(...a), rg=(max-min)||1;
  const pts=a.map((x,i)=>`${(i/(a.length-1)*w).toFixed(1)},${(h-3-(x-min)/rg*(h-6)).toFixed(1)}`).join(" ");
  const up=a.at(-1)>=a[0];
  const color=getComputedStyle(document.body).getPropertyValue(up?"--up":"--down").trim();
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
}
FD.sparkSVG = sparkSVG;
function disposeCharts(){ FD.charts.forEach(c=>{try{c.dispose()}catch(e){}}); FD.charts=[];
  FD.timers.forEach(t=>clearInterval(t)); FD.timers=[]; }

/* ---------- shared UI builders ---------- */
const CAT = FD.CAT = {
  tw:{name:"台股",color:"#111214",icon:"🇹🇼"}, us:{name:"美股",color:"#3a3a3c",icon:"🇺🇸"},
  index:{name:"全球指數",color:"#8a8a8e",icon:"🌐"}, crypto:{name:"加密貨幣",color:"#6e6e73",icon:"₿"},
  bonds:{name:"債券利率",color:"#9a9aa0",icon:"🏦"}, futures:{name:"期貨商品",color:"#3a3a3c",icon:"🛢️"},
  fx:{name:"外匯",color:"#55555a",icon:"💱"}, macro:{name:"總經指標",color:"#2c2c2e",icon:"🏛️"},
};
function kpiCard(sym, label){
  const row=FD.bySym[sym], q=FD.quotes[sym];
  if(!row) return "";
  const name=label||row.name;
  return `<div class="card kpi" style="--kc:${CAT[row.cat].color};cursor:pointer" onclick="location.hash='#/asset/${encodeURIComponent(sym)}'">
    <div class="label"><span>${esc(name)}</span><span class="num">${esc(sym.replace(/=F$|=X$/,""))}</span></div>
    <div class="value">${q?fmt.num(q.price):"—"}<small style="font-size:12px;color:var(--muted)"> ${esc(row.ccy)}</small></div>
    <div class="delta ${cls(q?.chgPct)}">${q?fmt.pct(q.chgPct)+" ("+(q.chg>0?"+":"")+fmt.num(q.chg)+")":"資料載入中"}</div>
    <div class="sub" style="font-size:11px">${esc(quoteStatus(q,row))}</div>${sparkSVG(q?.spark)}</div>`;
}
FD.kpiCard = kpiCard;
function quoteTable(syms, opts={}){
  const rows=syms.map(s=>({row:FD.bySym[s],q:FD.quotes[s]})).filter(x=>x.row);
  const body=rows.map(({row,q})=>`<tr class="rowLink" onclick="location.hash='#/asset/${encodeURIComponent(row.sym)}'">
    <td class="name"><b>${esc(row.name)}</b> <small style="color:var(--faint)">${esc(row.sym)}</small></td>
    <td>${q?fmt.num(q.price):"—"}<br><small style="color:var(--muted)">${esc(quoteStatus(q,row))}</small></td><td>${pill(q?.chgPct)}</td>
    <td class="${cls(q?.chg)}">${q?(q.chg>0?"+":"")+fmt.num(q.chg):"—"}</td>
    <td>${q?.hi52?fmt.num(q.hi52):"—"}</td><td>${q?.lo52?fmt.num(q.lo52):"—"}</td>
    <td>${q?.price&&q?.hi52?fmt.pct((q.price/q.hi52-1)*100,1):"—"}</td>
    <td>${sparkSVG(q?.spark,76,24)}</td></tr>`).join("");
  return `<div class="tblWrap"><table class="sortable"><thead><tr>
    <th>標的</th><th>價格</th><th>漲跌%</th><th>漲跌</th><th>52週高</th><th>52週低</th><th>距高點</th><th>近月走勢</th>
    </tr></thead><tbody>${body}</tbody></table></div>`;
}
FD.quoteTable = quoteTable;
function heatTiles(syms){
  return `<div class="tiles">${syms.map(s=>{ const row=FD.bySym[s],q=FD.quotes[s];
    if(!row) return "";
    const p=q?.chgPct;  /* missing data shows —, never a fabricated 0.00% */
    if(p==null||!isFinite(p))
      return `<div class="tile" style="background:rgba(139,150,173,.14)" onclick="location.hash='#/asset/${encodeURIComponent(s)}'">
        <b>${esc(row.name)}</b><small>${esc(s)} · ${q?.price!=null?fmt.num(q.price):"—"}</small>
        <span class="pct">—</span></div>`;
    const a=Math.min(Math.abs(p)/4,1);
    const base=p>0? "246,70,93" : p<0? "14,203,129" : "139,150,173";
    const bg=document.body.classList.contains("intl")&&p!==0
      ? `rgba(${p>0?"14,203,129":"246,70,93"},${0.10+a*0.38})`
      : `rgba(${base},${0.10+a*0.38})`;
    return `<div class="tile" style="background:${bg}" onclick="location.hash='#/asset/${encodeURIComponent(s)}'">
      <b>${esc(row.name)}</b><small>${esc(s)} · ${q?fmt.num(q.price):"—"}</small>
      <span class="pct" title="${esc(quoteStatus(q,row))}">${fmt.pct(p)}</span></div>`;}).join("")}</div>`;
}
FD.heatTiles = heatTiles;
function srcLine(text, badge="snap", badgeText="快照"){
  return `<div class="src"><span class="badge ${badge}">${badgeText}</span><span>${esc(text)}</span></div>`;
}
FD.srcLine = srcLine;
function makeSortable(scope=document){
  $$("table.sortable",scope).forEach(tbl=>{
    $$("th",tbl).forEach((th,i)=>{ th.title="點擊排序";
      th.onclick=()=>{ const tb=tbl.tBodies[0]; if(!tb) return;
        const rows=[...tb.rows]; const dir=th._d=- (th._d||-1);
        rows.sort((a,b)=>{ const x=a.cells[i]?.innerText.replace(/[^0-9.\-]/g,""),
          y=b.cells[i]?.innerText.replace(/[^0-9.\-]/g,"");
          const nx=parseFloat(x), ny=parseFloat(y);
          if(isFinite(nx)&&isFinite(ny)) return (nx-ny)*dir;
          return a.cells[i].innerText.localeCompare(b.cells[i].innerText)*dir; });
        rows.forEach(r=>tb.appendChild(r)); }; });
  });
}
FD.makeSortable = makeSortable;
const symsOf = (cat,sub) => FD.universe.filter(r=>r.cat===cat&&(!sub||r.sub===sub)).map(r=>r.sym);
FD.symsOf = symsOf;

/* ---------- AI market brief (rule-based, transparent) ---------- */
async function aiBrief(){
  const q=s=>FD.quotes[s];
  const lines=[];
  const tw=q("^TWII"), sp=q("^GSPC"), nq=q("^IXIC"), vix=q("^VIX"), tnx=q("^TNX"), dxy=q("DX-Y.NYB"), gold=q("GC=F"), oil=q("CL=F");
  if(sp) lines.push(`美股 S&P 500 ${fmt.num(sp.price)}（${fmt.pct(sp.chgPct)}），Nasdaq ${nq?fmt.pct(nq.chgPct):"—"}，VIX ${vix?fmt.num(vix.price):"—"}${vix?(vix.price>30?"，市場處於高恐慌區":vix.price>20?"，波動偏高":vix.price<15?"，市場情緒平穩":"，波動正常"):""}。`);
  if(tw) lines.push(`台股加權指數 ${fmt.num(tw.price)}（${fmt.pct(tw.chgPct)}），台積電 ${q("2330.TW")?fmt.num(q("2330.TW").price)+"（"+fmt.pct(q("2330.TW").chgPct)+"）":"—"}。`);
  if(tnx) lines.push(`美國 10 年公債殖利率 ${fmt.num(tnx.price)}%，美元指數 ${dxy?fmt.num(dxy.price):"—"}，黃金 ${gold?fmt.num(gold.price):"—"}，WTI 原油 ${oil?fmt.num(oil.price):"—"}。`);
  try{
    const fng=await fetchJSON("https://api.alternative.me/fng/?limit=1",{ttl:600000});
    const d=fng.data[0];
    lines.push(`加密貨幣恐懼貪婪指數 ${d.value}（${d.value_classification}）。`);
  }catch(e){}
  try{
    const g=await fetchJSON("https://api.coingecko.com/api/v3/global",{ttl:300000});
    const d=g.data;
    lines.push(`加密市場總市值 ${fmt.money(d.total_market_cap.usd)}（24h ${fmt.pct(d.market_cap_change_percentage_24h_usd)}），BTC 市占 ${d.market_cap_percentage.btc.toFixed(1)}%。`);
  }catch(e){}
  /* breadth: stocks only (tw/us), same definition as the gauge */
  const stocks=FD.universe.filter(r=>r.cat==="tw"||r.cat==="us")
    .map(r=>FD.quotes[r.sym]).filter(x=>x?.chgPct!=null);
  if(stocks.length){
    const up=stocks.filter(x=>x.chgPct>0).length;
    const down=stocks.filter(x=>x.chgPct<0).length;
    const flat=stocks.length-up-down;
    lines.push(`台股+美股 ${stocks.length} 檔中上漲 ${up}、下跌 ${down}、平盤 ${flat}（上漲占比 ${(up/stocks.length*100).toFixed(0)}%），市場廣度${up/stocks.length>0.6?"偏強":up/stocks.length<0.4?"偏弱":"中性"}。`);
  }
  lines.push(`數據時間：行情檔案時間 ${fmt.date(FD.quotesAt)}（台北）；各資產報價日期可能不同，請查各標的時間；加密數據為查詢快照。`);
  return lines;
}

/* ---------- overview ---------- */
FD.pages.overview = {
  title:"總覽", sub:"跨資產精華總覽，細節請進各分類頁",
  async render(el){
    const version=FD.routeVersion;
    el.innerHTML = `
    <div class="grid g4" id="ovKpi">
      ${["^TWII","^GSPC","^IXIC","^VIX"].map(s=>kpiCard(s)).join("")}
    </div>
    <div class="grid g4" style="margin-top:14px">
      ${["2330.TW","NVDA","GC=F","CL=F"].map(s=>kpiCard(s)).join("")}
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card aiBox"><h3>🤖 AI 市場解讀 <span class="badge">規則式生成</span></h3>
        <p class="sub">依行情快照數據自動彙整（非投資建議）· 行情更新於 ${fmt.date(FD.quotesAt)}（台北）</p>
        <div id="aiBrief" class="loading">分析中…</div></div>
      <div class="card"><h3>加密貨幣行情 <span class="badge snap">查詢快照</span></h3>
        <p class="sub">Binance 現貨查詢 · 點擊進加密貨幣頁</p>
        <div id="ovCrypto" class="loading">連線 Binance…</div></div>
    </div>

    <h2 class="sectionTitle">市場全景 <small>Market Panorama · 行情快照數據</small></h2>
    <div class="grid g3">
      <div class="card netCard span2"><h3>跨資產網絡 <span class="badge">快照數據</span></h3>
        <p class="sub">節點大小與顏色依漲跌，位置為示意 · 流動光點為模擬裝飾，不代表任何數據 · 移動滑鼠/手指可擾動網絡</p>
        <canvas id="ovNet"></canvas>
        <div class="src"><span>Yahoo Finance／TWSE · 快照 ${fmt.date(FD.quotesAt)}（台北）· 節點顏色依分類，大小依漲跌幅度</span></div></div>
      <div class="card"><h3>市場廣度儀表 <span class="badge">BREADTH</span></h3>
        <p class="sub">台股+美股追蹤標的各最近交易時段（非同時點）上漲/下跌/平盤</p>
        <div id="ovGauge" class="chart sm"></div>
        <div id="ovCatBars"></div></div>
    </div>
    <h2 class="sectionTitle">資產分類 <small>每個分類有獨立頁面與完整資料</small></h2>
    <div class="grid g4" id="catGrid"></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>跨資產最近交易漲跌排行</h3><p class="sub">各標的最近交易時段，非同時點；依漲跌幅排序</p>
        <div id="ovRank"></div>${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt)+"（台北）","delay","延遲/快照")}</div>
      <div class="card"><h3>全球指數熱力圖</h3><p class="sub">顏色深淺 = 漲跌幅度</p>
        ${heatTiles(symsOf("index"))}
        ${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>殖利率曲線（美國公債）</h3><p class="sub">今日 vs 1個月前 vs 1年前</p>
        <div id="ovCurve" class="chart sm"></div><div id="ovCurveSrc"></div></div>
      <div class="card"><h3>最新財經新聞</h3><p class="sub">MarketWatch / BBC / Fed / CNBC</p>
        <div id="ovNews" class="loading">載入新聞…</div></div>
    </div>`;
    const cats=[
      ["stocks","📈","股市","台股全市場、美股、全球指數與 ETF，含估值與排行","#3a3a3c"],
      ["crypto","₿","加密貨幣","現貨、合約資金費率、DeFi、穩定幣、鏈上與情緒","#6e6e73"],
      ["bonds","🏦","債券與利率","殖利率曲線、信用利差、債券 ETF、Fed 利率","#9a9aa0"],
      ["futures","🛢️","期貨與商品","股指、能源、金屬、農產品期貨與 COT 持倉","#3a3a3c"],
      ["fx","💱","外匯","主要貨幣對、交叉匯率、貨幣強弱與台幣匯率","#55555a"],
      ["macro","🏛️","總經指標","通膨、就業、GDP、M2、Fed 資產負債表","#2c2c2e"],
      ["sentiment","🧭","情緒與新聞","VIX 家族、恐懼貪婪、預測市場與財經新聞","#c7c7cc"],
      ["backtest","🧪","深度回測","多資產多策略回測、績效風險分析與參數掃描","#111214"],
    ];
    $("#catGrid").innerHTML = cats.map(([id,icon,name,desc,color])=>`
      <div class="card catCard" style="--kc:${color}" onclick="location.hash='#/${id}'">
        <div class="icon">${icon}</div><h3>${name}</h3><p>${desc}</p>
        <span class="go">進入分類 →</span></div>`).join("");
    /* ranking */
    const ranked = FD.universe.map(r=>({r,q:FD.quotes[r.sym]}))
      .filter(x=>x.q?.chgPct!=null).sort((a,b)=>b.q.chgPct-a.q.chgPct);
    const top=ranked.slice(0,6), bot=ranked.slice(-6).reverse();
    const rankRow=({r,q})=>`<div class="barRow" style="cursor:pointer" onclick="location.hash='#/asset/${encodeURIComponent(r.sym)}'">
      <span>${esc(r.name)}</span>
      <span class="track"><span class="fill" style="left:${q.chgPct<0?50-Math.min(Math.abs(q.chgPct)*6,50):50}%;width:${Math.min(Math.abs(q.chgPct)*6,50)}%;background:var(--${q.chgPct>=0?"up":"down"})"></span></span>
      <span class="val ${cls(q.chgPct)}">${fmt.pct(q.chgPct)}</span></div>`;
    $("#ovRank").innerHTML = `<b style="color:var(--up)">漲幅領先</b>${top.map(rankRow).join("")}
      <b style="color:var(--down);display:block;margin-top:10px">跌幅領先</b>${bot.map(rankRow).join("")}`;
    aiBrief().then(lines=>{
      if(version!==FD.routeVersion)return;
      const box=$("#aiBrief"); if(box) box.outerHTML=`<ul>${lines.map(l=>`<li>${esc(l)}</li>`).join("")}</ul>`;
    });
    /* crypto mini */
    try{
      const syms=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT","XRPUSDT","DOGEUSDT"];
      const data=await fetchJSON("https://data-api.binance.vision/api/v3/ticker/24hr?symbols="+encodeURIComponent(JSON.stringify(syms)),{ttl:30000});
      if(version!==FD.routeVersion)return;
      const box=document.getElementById("ovCrypto");
      if(box) box.innerHTML=`<div class="tblWrap"><table><thead><tr><th>幣種</th><th>價格 (USDT)</th><th>24h</th><th>24h 成交額</th></tr></thead>
        <tbody>${data.map(d=>`<tr class="rowLink" onclick="location.hash='#/crypto'"><td class="name"><b>${d.symbol.replace("USDT","")}</b></td>
        <td>${fmt.num(+d.lastPrice)}</td><td>${pill(+d.priceChangePercent)}</td><td>${fmt.money(+d.quoteVolume)}</td></tr>`).join("")}</tbody></table></div>`+srcLine("Binance 24h ticker · 最新報價 "+fmt.date(Math.max(...data.map(d=>+d.closeTime))),"snap","查詢快照");
    }catch(e){ const b=$("#ovCrypto"); if(b) b.innerHTML=`<div class="err">Binance 連線失敗：${esc(e.message)}</div>`; }
    if(version!==FD.routeVersion)return;
    drawPanorama();
    drawCurve($("#ovCurve"), $("#ovCurveSrc"));
    loadNews($("#ovNews"), 6);
  }
};


/* ---------- overview panorama: animated network + gauge ---------- */
let netRAF=null;
function drawPanorama(){
  const rows=FD.universe.map(r=>({r,q:FD.quotes[r.sym]})).filter(x=>x.q?.chgPct!=null);
  if(!rows.length) return;
  const upC=getComputedStyle(document.body).getPropertyValue("--up").trim()||"#d92d42";
  const dnC=getComputedStyle(document.body).getPropertyValue("--down").trim()||"#0a9d6c";
  const catIds=["tw","us","index","bonds","futures","fx"];
  const catName={tw:"台股",us:"美股",index:"指數",bonds:"債券",futures:"期貨",fx:"外匯"};
  const catColor={tw:"#f6465d",us:"#4f8cff",index:"#38bdf8",bonds:"#a78bfa",futures:"#f7931a",fx:"#2dd4bf"};
  const byCat={}; rows.forEach(x=>{(byCat[x.r.cat]??=[]).push(x);});
  /* gauge: breadth over stocks only (tw/us), up/down/flat */
  const stockRows=rows.filter(x=>x.r.cat==="tw"||x.r.cat==="us");
  const up=stockRows.filter(x=>x.q.chgPct>0).length;
  const down=stockRows.filter(x=>x.q.chgPct<0).length;
  const flat=stockRows.length-up-down;
  const pct=stockRows.length?Math.round(up/stockRows.length*100):0;
  const gEl=$("#ovGauge");
  if(gEl&&window.echarts) echart(gEl,{tooltip:{formatter:`上漲 ${up} · 下跌 ${down} · 平盤 ${flat}（台股+美股 ${stockRows.length} 檔）`},
    series:[{type:"gauge",startAngle:210,endAngle:-30,min:0,max:100,radius:"105%",center:["50%","62%"],
      progress:{show:true,width:16,roundCap:true,itemStyle:{color:{type:"linear",x:0,y:0,x2:1,y2:0,
        colorStops:[{offset:0,color:"#2dd4bf"},{offset:.55,color:"#e8b93e"},{offset:1,color:"#f6465d"}]}}},
      axisLine:{roundCap:true,lineStyle:{width:16,color:[[1,"#eeeeef"]]}},
      axisTick:{show:false},splitLine:{show:false},axisLabel:{show:false},pointer:{show:false},
      anchor:{show:false},
      detail:{valueAnimation:true,formatter:"{value}%",fontSize:34,fontWeight:800,color:"#111214",offsetCenter:[0,"-8%"]},
      title:{offsetCenter:[0,"26%"],color:"#767a7e",fontSize:12},
      data:[{value:pct,name:`上漲 ${up} · 下跌 ${down} · 平盤 ${flat}`}]}]});
  /* category momentum bars (colored) */
  const cb=$("#ovCatBars");
  if(cb){
    const stats=catIds.filter(c=>byCat[c]?.length).map(c=>{
      const a=byCat[c], avg=a.reduce((t,x)=>t+x.q.chgPct,0)/a.length;
      return {c,avg,n:a.length};}).sort((a,b)=>b.avg-a.avg);
    const max=Math.max(...stats.map(x=>Math.abs(x.avg)),0.5);
    cb.innerHTML=stats.map(x=>`<div class="barRow" style="grid-template-columns:58px 1fr 74px;margin:9px 0">
      <span><i style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${catColor[x.c]};margin-right:5px"></i><b>${catName[x.c]}</b></span>
      <span class="track" style="height:16px"><span class="fill" style="left:${x.avg<0?50-Math.abs(x.avg)/max*50:50}%;width:${Math.abs(x.avg)/max*50}%;background:${x.avg>=0?upC:dnC}"></span>
      <span style="position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(0,0,0,.25)"></span></span>
      <span class="val ${cls(x.avg)}">${fmt.pct(x.avg)}</span></div>`).join("");
  }
  /* animated network canvas */
  const cv=document.getElementById("ovNet"); if(!cv||typeof cv.getContext!=="function")return;
  const ctx=cv.getContext("2d");if(!ctx)return;
  const DPR=Math.min(window.devicePixelRatio||1,2);
  let W=0,H=0,nodes=[],edges=[],pulses=[],ripples=[],mouse={x:-999,y:-999};
  function resize(){
    if(!cv.isConnected){window.removeEventListener("resize",resize);return;}
    const r=cv.getBoundingClientRect(); W=r.width; H=r.height;
    cv.width=W*DPR; cv.height=H*DPR; ctx.setTransform(DPR,0,0,DPR,0,0);
    build();
  }
  function build(){
    nodes=[]; edges=[];
    const cx=W/2, cy=H/2, R=Math.min(W,H)*0.34;
    const hubs=catIds.map((c,i)=>{
      const a=(i/catIds.length)*Math.PI*2-Math.PI/2;
      const n={x:cx+Math.cos(a)*R,y:cy+Math.sin(a)*R*0.82,bx:cx+Math.cos(a)*R,by:cy+Math.sin(a)*R*0.82,
        r:13,color:catColor[c],label:catName[c],hub:true,ph:Math.random()*6.28};
      nodes.push(n); return n;
    });
    const center={x:cx,y:cy,bx:cx,by:cy,r:16,color:"#ffffff",label:"AI",hub:true,ph:0};
    nodes.push(center);
    hubs.forEach(h=>edges.push([center,h]));
    hubs.forEach((h,i)=>edges.push([h,hubs[(i+1)%hubs.length]]));
    catIds.forEach((c,i)=>{
      const top=[...(byCat[c]||[])].sort((a,b)=>Math.abs(b.q.chgPct)-Math.abs(a.q.chgPct)).slice(0,9);
      top.forEach((x,j)=>{
        const a=(j/top.length)*Math.PI*2+i;
        const d=44+((j*37)%46);
        const n={x:hubs[i].x+Math.cos(a)*d,y:hubs[i].y+Math.sin(a)*d*0.8,
          bx:hubs[i].x+Math.cos(a)*d,by:hubs[i].y+Math.sin(a)*d*0.8,
          r:2.6+Math.min(Math.abs(x.q.chgPct),8)*0.75,
          color:x.q.chgPct>=0?upC:dnC,label:x.r.name,ph:Math.random()*6.28};
        nodes.push(n); edges.push([hubs[i],n]);
        if(j%3===0) edges.push([n,hubs[(i+1)%hubs.length]]);
      });
    });
  }
  cv.addEventListener("pointermove",e=>{const r=cv.getBoundingClientRect();mouse.x=e.clientX-r.left;mouse.y=e.clientY-r.top;});
  cv.addEventListener("pointerleave",()=>{mouse.x=-999;mouse.y=-999;});
  cv.addEventListener("pointerdown",e=>{const r=cv.getBoundingClientRect();
    ripples.push({x:e.clientX-r.left,y:e.clientY-r.top,r:4,a:.8});});
  let t=0,lastPulse=0;
  function frame(ts){
    if(!document.body.contains(cv)){ cancelAnimationFrame(netRAF); return; }
    t+=0.016;
    ctx.clearRect(0,0,W,H);
    nodes.forEach(n=>{
      n.x=n.bx+Math.sin(t*0.9+n.ph)*5; n.y=n.by+Math.cos(t*0.8+n.ph)*4;
      const dx=n.x-mouse.x, dy=n.y-mouse.y, d2=dx*dx+dy*dy;
      if(d2<110*110){ const d=Math.sqrt(d2)||1, f=(110-d)/110*22; n.x+=dx/d*f; n.y+=dy/d*f; }
    });
    edges.forEach(([a,b])=>{
      ctx.strokeStyle="rgba(120,220,210,.16)"; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
    });
    if(ts-lastPulse>260 && edges.length){ lastPulse=ts;
      const e=edges[Math.floor(Math.random()*edges.length)];
      pulses.push({a:e[0],b:e[1],p:0,color:e[1].color}); }
    pulses=pulses.filter(p=>p.p<=1);
    pulses.forEach(p=>{ p.p+=0.022;
      const x=p.a.x+(p.b.x-p.a.x)*p.p, y=p.a.y+(p.b.y-p.a.y)*p.p;
      ctx.fillStyle=p.color; ctx.shadowColor=p.color; ctx.shadowBlur=10;
      ctx.beginPath(); ctx.arc(x,y,2.2,0,6.29); ctx.fill(); ctx.shadowBlur=0; });
    if(Math.random()<0.012){ const n=nodes[Math.floor(Math.random()*nodes.length)];
      ripples.push({x:n.x,y:n.y,r:4,a:.55,color:n.color}); }
    ripples=ripples.filter(r=>r.a>0.02);
    ripples.forEach(r=>{ r.r+=1.5; r.a*=0.95;
      ctx.strokeStyle=(r.color||"#2dd4bf"); ctx.globalAlpha=r.a; ctx.lineWidth=1.4;
      ctx.beginPath(); ctx.arc(r.x,r.y,r.r,0,6.29); ctx.stroke(); ctx.globalAlpha=1; });
    nodes.forEach(n=>{
      ctx.fillStyle=n.color; ctx.shadowColor=n.color; ctx.shadowBlur=n.hub?18:8;
      ctx.beginPath(); ctx.arc(n.x,n.y,n.r,0,6.29); ctx.fill(); ctx.shadowBlur=0;
      if(n.hub){ ctx.fillStyle=n.label==="AI"?"#111214":"#fff";
        ctx.font=`800 ${n.label==="AI"?11:12}px sans-serif`;
        ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.fillText(n.label,n.x,n.y); }
    });
    netRAF=requestAnimationFrame(frame);
  }
  resize();
  window.addEventListener("resize",resize);
  cancelAnimationFrame(netRAF);
  netRAF=requestAnimationFrame(frame);
}

async function drawCurve(el, srcEl){
  try{
    const d=await localJSON("curve.json");
    const rows=d.rows; if(!rows.length) throw new Error("無資料");
    const pick=(back)=>rows[Math.max(0,rows.length-1-back)];
    const series=[[rows.at(-1),"最新 "+rows.at(-1).date,"#111214",3],
                  [pick(21),"約1個月前 "+pick(21).date,"#9a9aa0",2],
                  [pick(250),"約1年前 "+pick(250).date,"#9a9a9a",2]]
      .filter((x,i,a)=>i===0||x[0].date!==a[0][0].date);
    echart(el,{legend:{textStyle:{color:"#767a7e"},top:0},
      xAxis:{type:"category",data:d.tenors,...AXIS},
      yAxis:{type:"value",scale:true,axisLabel:{...AXIS.axisLabel,formatter:"{value}%"},splitLine:AXIS.splitLine},
      series:series.map(([row,name,color,w])=>({name,type:"line",smooth:true,symbol:"circle",symbolSize:6,
        lineStyle:{width:w,color},itemStyle:{color},data:d.keys.map(k=>row[k])}))});
    if(srcEl) srcEl.innerHTML=srcLine(`U.S. Treasury 每日 par yield curve · 最新 ${rows.at(-1).date}`,"snap","每日快照");
    return d;
  }catch(e){ if(el) el.innerHTML=`<div class="err">殖利率曲線載入失敗：${esc(e.message)}</div>`; }
}
FD.drawCurve = drawCurve;

function newsDate(s){
  const d=new Date(s);
  if(isNaN(d)) return s||"—";
  return d.toLocaleString("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hour12:false});
}
async function loadNews(el, limit=12){
  try{
    const d=await localJSON("news.json");
    const items=d.items.slice(0,limit);
    el.innerHTML=items.map(n=>{
      const url=safeNewsUrl(n.link);
      const title=esc(n.title);
      const headline=url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${title}</a>`:`<span>${title}</span>`;
      return `<div class="newsItem">
      ${headline}
      ${n.desc?`<p>${esc(n.desc)}</p>`:""}
      <small>${esc(n.source)} · ${esc(newsDate(n.date))}（台北）</small></div>`;
    }).join("")
      + srcLine("RSS 彙整 · 更新於 "+fmt.date(d.updated_at),"snap","定時快照");
  }catch(e){ el.innerHTML=`<div class="err">新聞載入失敗：${esc(e.message)}</div>`; }
}
FD.loadNews = loadNews;

/* ---------- stocks ---------- */
function subTabs(el, tabs, active, onPick){
  el.innerHTML=tabs.map(([id,name])=>`<button data-id="${id}" class="${id===active?"active":""}">${name}</button>`).join("");
  $$("button",el).forEach(b=>b.onclick=()=>onPick(b.dataset.id));
}
FD.subTabs = subTabs;

FD.pages.stocks = {
  title:"股市", sub:"台股全市場 · 美股 · 全球指數 · ETF",
  async render(el){
    el.innerHTML=`
    <div class="grid g4">${["^TWII","^GSPC","^IXIC","^N225"].map(s=>kpiCard(s)).join("")}</div>
    <div class="tabs" id="stockTabs" style="margin-top:18px"></div>
    <div id="stockBody"></div>`;
    const tabs=[["tw","🇹🇼 台股"],["us","🇺🇸 美股"],["index","🌐 全球指數"],["twall","台股全市場排行"]];
    const draw=async(id)=>{
      subTabs($("#stockTabs"),tabs,id,draw);
      const body=$("#stockBody");
      if(id==="twall"){ body.innerHTML=`<div class="loading">載入台股全市場資料…</div>`; return drawTwAll(body); }
      const cat=id;
      const subs=[...new Set(FD.universe.filter(r=>r.cat===cat).map(r=>r.sub))];
      body.innerHTML=`
        <div class="card"><h3>${CAT[cat].name}熱力圖</h3><p class="sub">點擊任一標的看 K 線、指標與 AI 評分</p>
          ${heatTiles(symsOf(cat))}${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
        ${subs.map(sub=>`<h2 class="sectionTitle">${esc(sub)} <small>${symsOf(cat,sub).length} 檔</small></h2>
          <div class="card">${quoteTable(symsOf(cat,sub))}</div>`).join("")}`;
      makeSortable(body);
    };
    draw("tw");
  }
};
async function drawTwAll(body){
  try{
    const d=await localJSON("twse.json");
    body.innerHTML=`
    <div class="controls">
      <label>搜尋 <input type="search" id="twQ" placeholder="代號或名稱"></label>
      <label>排序 <select id="twSort">
        <option value="amount">成交金額</option><option value="chgPct">漲跌幅</option>
        <option value="pe">本益比(低→高)</option><option value="yld">殖利率(高→低)</option>
        <option value="pb">淨值比(低→高)</option></select></label>
      <span style="color:var(--muted);font-size:13px">資料日期 ${esc(d.date)} · 共 ${d.rows.length} 檔上市證券</span>
    </div>
    <div class="card"><div id="twTbl"></div>
    ${srcLine("TWSE 證交所正式盤後資料· 更新於 "+fmt.date(d.updated_at),"snap","每日快照")}</div>`;
    const render=()=>{
      const q=$("#twQ").value.trim(), sort=$("#twSort").value;
      let rows=d.rows.map(r=>({...r,chgPct:r.close&&r.chg!=null? r.chg/(r.close-r.chg)*100:null}));
      if(q) rows=rows.filter(r=>r.code.includes(q)||r.name.includes(q));
      const key={amount:r=>-(r.amount||0),chgPct:r=>-(r.chgPct??-999),
                 pe:r=>r.pe>0?r.pe:9999,yld:r=>-(r.yld||0),pb:r=>r.pb>0?r.pb:9999}[sort];
      rows.sort((a,b)=>key(a)-key(b));
      $("#twTbl").innerHTML=`<div class="tblWrap"><table><thead><tr>
        <th>代號</th><th>名稱</th><th>收盤</th><th>漲跌%</th><th>成交金額</th><th>本益比</th><th>淨值比</th><th>殖利率%</th></tr></thead>
        <tbody>${rows.slice(0,120).map(r=>`<tr ${FD.bySym[r.code+".TW"]?`class="rowLink" onclick="location.hash=\'#/asset/${esc(r.code)}.TW\'"`:`title="未收錄此標的歷史資料"`}>
          <td>${esc(r.code)}</td><td class="name">${esc(r.name)}</td><td>${fmt.num(r.close)}</td>
          <td>${pill(r.chgPct)}</td><td>${fmt.vol(r.amount)}</td>
          <td>${r.pe>0?fmt.num(r.pe,1):"—"}${r.pe>0&&r.peDate&&r.peDate!==d.date?`<br><small>${esc(r.peDate)}</small>`:""}</td><td>${r.pb>0?fmt.num(r.pb,2):"—"}${r.pb>0&&r.valuationDate?`<br><small>${esc(r.valuationDate)}</small>`:""}</td>
          <td>${r.yld!=null?fmt.num(r.yld,2):"—"}${r.yld!=null&&r.valuationDate?`<br><small>${esc(r.valuationDate)}</small>`:""}</td></tr>`).join("")}</tbody></table></div>
        <p class="sub" style="margin-top:8px">顯示前 120 檔（共 ${rows.length} 檔符合），僅已追蹤標的可點擊開啟歷史資料，其餘僅顯示證交所盤後行情。</p>`;
    };
    $("#twQ").oninput=render; $("#twSort").onchange=render; render();
  }catch(e){ body.innerHTML=`<div class="err">台股全市場資料載入失敗：${esc(e.message)}</div>`; }
}

/* ---------- bonds ---------- */
FD.pages.bonds = {
  title:"債券與利率", sub:"殖利率曲線 · 信用利差 · 債券 ETF · Fed 利率",
  async render(el){
    el.innerHTML=`
    <div class="grid g4">${["^IRX","^FVX","^TNX","^TYX"].map(s=>kpiCard(s)).join("")}</div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>美國公債殖利率曲線</h3><p class="sub">1個月至30年 par yield，多日期疊加看曲線形狀變化</p>
        <div id="bondCurve" class="chart"></div><div id="bondCurveSrc"></div></div>
      <div class="card"><h3>殖利率與利差歷史</h3><p class="sub">10年期、2年期與 10Y-2Y 利差（FRED）</p>
        <div id="bondHist" class="chart"></div><div id="bondHistSrc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>信用利差</h3><p class="sub">高收益債與投資級債 OAS（利差擴大 = 信用風險升溫）</p>
        <div id="creditChart" class="chart sm"></div><div id="creditSrc"></div></div>
      <div class="card"><h3>實質殖利率與通膨預期</h3><p class="sub">10年 TIPS 實質殖利率、5年損益兩平通膨率</p>
        <div id="realChart" class="chart sm"></div><div id="realSrc"></div></div>
    </div>
    <h2 class="sectionTitle">債券 ETF</h2>
    <div class="card">${quoteTable(symsOf("bonds","債券 ETF"))}
      ${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
    <div class="card" style="margin-top:14px"><h3>美國聯邦債務</h3><p class="sub">Treasury FiscalData 官方公布資料</p>
      <div id="debtBox" class="loading">載入中…</div></div>`;
    makeSortable(el);
    drawCurve($("#bondCurve"),$("#bondCurveSrc"));
    fredChart($("#bondHist"),["DGS10","DGS2","T10Y2Y"],$("#bondHistSrc"),"%");
    fredChart($("#creditChart"),["BAMLH0A0HYM2","BAMLC0A0CM","BAMLC0A4CBBB"],$("#creditSrc"),"%");
    fredChart($("#realChart"),["DFII10","T5YIE"],$("#realSrc"),"%");
    try{
      const d=await fetchJSON("https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page[size]=30",{ttl:3600000});
      const rows=d.data, last=rows[0], first=rows.at(-1);
      $("#debtBox").innerHTML=`<div class="statGrid">
        <div class="stat"><small>總債務（${esc(last.record_date)}）</small><b>${fmt.money(+last.tot_pub_debt_out_amt)}</b></div>
        <div class="stat"><small>公眾持有</small><b>${fmt.money(+last.debt_held_public_amt)}</b></div>
        <div class="stat"><small>政府帳戶持有</small><b>${fmt.money(+last.intragov_hold_amt)}</b></div>
        <div class="stat"><small>近30筆變化</small><b class="${cls(+last.tot_pub_debt_out_amt-+first.tot_pub_debt_out_amt)}">${fmt.money(+last.tot_pub_debt_out_amt-+first.tot_pub_debt_out_amt)}</b></div>
        </div>${srcLine("api.fiscaldata.treasury.gov · 官方公布","snap","官方公布")}`;
    }catch(e){ $("#debtBox").innerHTML=`<div class="err">債務資料載入失敗：${esc(e.message)}</div>`; }
  }
};
const FRED_COLORS=["#111214","#6e6e73","#9a9aa0","#3a3a3c","#c7c7cc","#55555a"];
async function fredChart(el, ids, srcEl, unit="", transform=null, opts={}){
  try{
    const d=await localJSON("fred.json");
    const shown=[];  /* what is actually plotted, for the source line */
    const series=ids.filter(id=>d.series[id]).map((id,i)=>{
      let {dates,values,name}=d.series[id];
      const fn=typeof transform==="function"? transform : transform?.[id];
      if(fn){ const t=fn(dates,values); dates=t.dates; values=t.values; }
      shown.push({id,name,last:values.at(-1),date:dates.at(-1)});
      return {name:`${name} (${id})`,type:"line",showSymbol:false,smooth:true,
        yAxisIndex:opts.dualAxis? i:0,
        lineStyle:{width:2,color:FRED_COLORS[i%6]},itemStyle:{color:FRED_COLORS[i%6]},
        data:dates.map((dt,j)=>[dt,values[j]])};
    });
    const yOne={type:"value",scale:true,axisLabel:{...AXIS.axisLabel,formatter:"{value}"+unit},splitLine:AXIS.splitLine};
    echart(el,{legend:{textStyle:{color:"#767a7e",fontSize:11},top:0,type:"scroll"},
      xAxis:{type:"time",...AXIS},
      yAxis:opts.dualAxis? series.map((s,i)=>({...yOne,name:shown[i]?.name||"",
        nameTextStyle:{color:"#767a7e",fontSize:11},
        splitLine:i? {show:false}:AXIS.splitLine})) : yOne,
      dataZoom:[{type:"inside"},{type:"slider",height:18,bottom:0,borderColor:"#d8d9da",
        fillerColor:"rgba(0,0,0,.08)",textStyle:{color:"#767a7e"}}],
      grid:{left:8,right:14,top:34,bottom:44,containLabel:true},series});
    if(srcEl) srcEl.innerHTML=srcLine(
      `FRED · 圖上最新值 ${shown.map(s=>`${s.name} ${s.last!=null?fmt.num(s.last):"—"}${unit}（${s.date||"—"}）`).join(" / ")} · 快照更新於 ${fmt.date(d.updated_at)}`,
      "snap","每日快照");
    return d;
  }catch(e){ if(el) el.innerHTML=`<div class="err">FRED 資料載入失敗：${esc(e.message)}</div>`; }
}
FD.fredChart = fredChart;
const yoy=yearOverYear;

/* ---------- futures ---------- */
FD.pages.futures = {
  title:"期貨與商品", sub:"股指 · 能源 · 金屬 · 農產品 · 畜產期貨",
  async render(el){
    el.innerHTML=`
    <div class="grid g4">${["ES=F","NQ=F","GC=F","CL=F"].map(s=>kpiCard(s)).join("")}</div>
    <div class="grid g4" style="margin-top:14px">${["SI=F","HG=F","NG=F","DX-Y.NYB"].map(s=>kpiCard(s)).join("")}</div>
    <div class="card" style="margin-top:14px"><h3>商品熱力圖</h3><p class="sub">全部期貨標的今日漲跌</p>
      ${heatTiles(symsOf("futures"))}${srcLine("Yahoo Finance 連續合約 · 更新於 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
    ${[...new Set(FD.universe.filter(r=>r.cat==="futures").map(r=>r.sub))].map(sub=>`
      <h2 class="sectionTitle">${esc(sub)}</h2><div class="card">${quoteTable(symsOf("futures",sub))}</div>`).join("")}
    <div class="card" style="margin-top:14px"><h3>CFTC 交易人持倉報告（COT）</h3>
      <p class="sub">投機部位淨多空（非商業淨部位）· 每週五公布週二部位</p>
      <div id="cotBox" class="loading">載入 CFTC 資料…</div></div>`;
    makeSortable(el);
    try{
      const url="https://publicreporting.cftc.gov/resource/6dca-aqww.json?$limit=400&$order=report_date_as_yyyy_mm_dd%20DESC";
      const data=await fetchJSON(url,{ttl:3600000,timeout:25000});
      const latest=data[0]?.report_date_as_yyyy_mm_dd?.slice(0,10);
      const rows=data.filter(r=>r.report_date_as_yyyy_mm_dd?.slice(0,10)===latest)
        .map(r=>({name:r.market_and_exchange_names,
          net:(+r.noncomm_positions_long_all||0)-(+r.noncomm_positions_short_all||0),
          oi:+r.open_interest_all||0}))
        .filter(r=>r.oi>50000).sort((a,b)=>Math.abs(b.net)-Math.abs(a.net)).slice(0,18);
      $("#cotBox").innerHTML=`<div class="tblWrap"><table><thead><tr><th>市場</th><th>投機淨部位</th><th>未平倉量</th><th>淨部位/OI</th></tr></thead>
        <tbody>${rows.map(r=>`<tr><td class="name" style="font-size:12.5px">${esc(r.name)}</td>
          <td class="${cls(r.net)}">${r.net>0?"+":""}${r.net.toLocaleString()}</td>
          <td>${r.oi.toLocaleString()}</td><td>${fmt.pct(r.net/r.oi*100,1)}</td></tr>`).join("")}</tbody></table></div>
        ${srcLine("CFTC publicreporting.cftc.gov · 報告日 "+latest,"snap","官方公布")}`;
    }catch(e){ $("#cotBox").innerHTML=`<div class="err">COT 資料載入失敗：${esc(e.message)}</div>`; }
  }
};

/* ---------- fx ---------- */
FD.pages.fx = {
  title:"外匯", sub:"主要貨幣對 · 交叉匯率 · 貨幣強弱 · 台幣匯率",
  async render(el){
    el.innerHTML=`
    <div class="grid g4">${["TWD=X","JPY=X","EURUSD=X","DX-Y.NYB"].map(s=>kpiCard(s)).join("")}</div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>貨幣強弱（今日）</h3><p class="sub">以美元為基準的相對強弱，右強左弱</p>
        <div id="fxStrength"></div>${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
      <div class="card"><h3>交叉匯率矩陣</h3><p class="sub">ECB 每日參考匯率換算（Frankfurter）</p>
        <div id="fxMatrix" class="loading">載入匯率…</div></div>
    </div>
    <div class="card" style="margin-top:14px"><h3>貨幣對熱力圖</h3>${heatTiles(symsOf("fx"))}</div>
    <h2 class="sectionTitle">全部貨幣對</h2>
    <div class="card">${quoteTable(symsOf("fx"))}
      ${srcLine("Yahoo Finance／TWSE · 快照 "+fmt.date(FD.quotesAt),"delay","延遲/快照")}</div>
    <div class="card" style="margin-top:14px"><h3>美元/台幣長期走勢</h3><p class="sub">FRED DEXTAUS 日匯率</p>
      <div id="twdChart" class="chart sm"></div><div id="twdSrc"></div></div>`;
    makeSortable(el);
    /* strength: invert USD-base pairs */
    const pairs=[["台幣","TWD=X",1],["日圓","JPY=X",1],["歐元","EURUSD=X",-1],["英鎊","GBPUSD=X",-1],
      ["澳幣","AUDUSD=X",-1],["人民幣","CNY=X",1],["韓元","KRW=X",1],["加幣","USDCAD=X",1],
      ["瑞郎","USDCHF=X",1],["新幣","SGD=X",1],["泰銖","THB=X",1],["披索","MXN=X",1]];
    const strength=pairs.map(([name,sym,inv])=>({name,v:fxReturn(FD.quotes[sym]?.chgPct,inv===1),q:FD.quotes[sym],row:FD.bySym[sym]}))
      .sort((a,b)=>(b.v??-Infinity)-(a.v??-Infinity));
    const max=Math.max(...strength.filter(s=>s.v!=null).map(s=>Math.abs(s.v)),0.1);
    $("#fxStrength").innerHTML=strength.map(s=>`<div class="barRow"><span>${s.name}</span>
      <span class="track"><span class="fill" style="left:${s.v<0?50-Math.abs(s.v)/max*50:50}%;width:${Math.abs(s.v)/max*50}%;background:${s.v>=0?"#55555a":"#c7c7cc"}"></span></span>
      <span class="val" title="${esc(quoteStatus(s.q,s.row))}">${fmt.pct(s.v)}</span></div>`).join("");
    try{
      const d=await fetchJSON("https://api.frankfurter.dev/v1/latest?base=USD",{ttl:3600000});
      const ccys=["USD","EUR","JPY","GBP","AUD","CNY","HKD","KRW","SGD","CHF"];
      const rate=c=>c==="USD"?1:d.rates[c];
      $("#fxMatrix").innerHTML=`<div class="tblWrap"><table style="min-width:560px;font-size:12.5px"><thead><tr><th></th>
        ${ccys.map(c=>`<th>${c}</th>`).join("")}</tr></thead><tbody>
        ${ccys.map(a=>`<tr><td class="name"><b>${a}</b></td>${ccys.map(b=>
          `<td>${a===b?"—":fmt.num(rate(b)/rate(a),4)}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>${srcLine("Frankfurter / ECB 每日參考匯率 · 匯率日期 "+d.date,"snap","每日參考")}`;
    }catch(e){ $("#fxMatrix").innerHTML=`<div class="err">匯率載入失敗：${esc(e.message)}</div>`; }
    fredChart($("#twdChart"),["DEXTAUS"],$("#twdSrc"),"");
  }
};

/* ---------- macro ---------- */
FD.pages.macro = {
  title:"總經指標", sub:"通膨 · 就業 · 成長 · 貨幣 · 金融情勢（FRED）",
  async render(el){
    el.innerHTML=`
    <div class="grid g4" id="macroKpi"><div class="loading">載入總經數據…</div></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>通膨年增率</h3><p class="sub">CPI、核心 CPI、PCE（YoY %，由指數計算）</p>
        <div id="cpiChart" class="chart sm"></div><div id="cpiSrc"></div></div>
      <div class="card"><h3>就業市場</h3><p class="sub">失業率（FRED UNRATE，月）</p>
        <div id="jobChart" class="chart sm"></div><div id="jobSrc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>貨幣政策與流動性</h3><p class="sub">聯邦基金利率、SOFR、30年房貸利率</p>
        <div id="rateChart" class="chart sm"></div><div id="rateSrc"></div></div>
      <div class="card"><h3>Fed 資產負債表與 M2</h3><p class="sub">量化寬鬆/緊縮規模（兆美元）</p>
        <div id="liqChart" class="chart sm"></div><div id="liqSrc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>金融情勢與壓力指數</h3><p class="sub">NFCI / STLFSI4（&gt;0 代表金融情勢偏緊）</p>
        <div id="fciChart" class="chart sm"></div><div id="fciSrc"></div></div>
      <div class="card"><h3>實質 GDP 與工業生產</h3><p class="sub">成長動能（雙軸：左 GDP 十億2017年美元（季調年率）、右工業生產指數）</p>
        <div id="gdpChart" class="chart sm"></div><div id="gdpSrc"></div></div>
    </div>
    <h2 class="sectionTitle">全部總經指標 <small>最新值與前值</small></h2>
    <div class="card"><div id="macroTbl" class="loading">載入中…</div></div>`;
    const d=await localJSON("fred.json").catch(()=>null);
    if(!d){ $("#macroKpi").innerHTML=`<div class="err">FRED 資料載入失敗</div>`; return; }
    const S=id=>d.series[id];
    const lastVal=id=>S(id)?.values.at(-1), lastDate=id=>S(id)?.dates.at(-1);
    const cpi=S("CPIAUCSL");
    const cpiYear=cpi?yearOverYear(cpi.dates,cpi.values):{dates:[],values:[]};
    const cpiYoY=cpiYear.values.at(-1)??null;
    const kpis=[["CPI 年增率",cpiYoY,"%","#c7c7cc",cpiYear.dates.at(-1)],
      ["失業率",lastVal("UNRATE"),"%","#2c2c2e",lastDate("UNRATE")],
      ["聯邦基金利率",lastVal("DFF"),"%","#111214",lastDate("DFF")],
      ["10年公債殖利率",lastVal("DGS10"),"%","#9a9aa0",lastDate("DGS10")],
      ["高收益債利差",lastVal("BAMLH0A0HYM2"),"%","#3a3a3c",lastDate("BAMLH0A0HYM2")],
      ["M2 貨幣供給",lastVal("M2SL"),"十億$","#3a3a3c",lastDate("M2SL")],
      ["密大消費者信心",lastVal("UMCSENT"),"","#55555a",lastDate("UMCSENT")],
      ["30年房貸利率",lastVal("MORTGAGE30US"),"%","#6e6e73",lastDate("MORTGAGE30US")]];
    $("#macroKpi").innerHTML=kpis.map(([name,v,unit,color,date])=>`
      <div class="card kpi" style="--kc:${color}"><div class="label"><span>${name}</span></div>
      <div class="value">${v!=null?fmt.num(v):"—"}<small style="font-size:12px;color:var(--muted)"> ${unit}</small></div>
      <div class="delta" style="color:var(--faint)">${date||""} · FRED</div></div>`).join("");
    fredChart($("#cpiChart"),["CPIAUCSL","CPILFESL","PCEPI"],$("#cpiSrc"),"%",yoy);
    fredChart($("#jobChart"),["UNRATE"],$("#jobSrc"),"%");
    fredChart($("#rateChart"),["DFF","SOFR","MORTGAGE30US"],$("#rateSrc"),"%");
    /* WALCL is in millions USD -> trillions /1e6; M2SL is in billions -> /1e3 */
    fredChart($("#liqChart"),["WALCL","M2SL"],$("#liqSrc"),"兆$", {
      WALCL:(dates,values)=>({dates,values:values.map(v=>+(v/1e6).toFixed(3))}),
      M2SL:(dates,values)=>({dates,values:values.map(v=>+(v/1e3).toFixed(3))}),
    });
    fredChart($("#fciChart"),["NFCI","STLFSI4"],$("#fciSrc"),"");
    fredChart($("#gdpChart"),["GDPC1","INDPRO"],$("#gdpSrc"),"",null,{dualAxis:true});
    const rows=Object.entries(d.series).map(([id,s])=>({id,...s,...(id==="CPALTT01USM657N"?{name:"CPI 月增率(OECD，未季調；停更)"}:{}),...(id==="GDPC1"||id==="DSPIC96"?{unit:"十億2017年美元，季調年率"}:{}),...(id==="GDP"?{unit:"十億美元，季調年率"}:{}),
      last:s.values.at(-1), prev:s.values.at(-2), date:s.dates.at(-1)}))
      .sort((a,b)=>a.name.localeCompare(b.name,"zh-Hant"));
    $("#macroTbl").innerHTML=`<div class="tblWrap"><table class="sortable"><thead><tr>
      <th>指標</th><th>代號</th><th>最新值</th><th>前值</th><th>變化</th><th>資料日期</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><td class="name">${esc(r.name)}</td><td>${r.id}</td>
        <td>${fmt.num(r.last)} ${esc(r.unit)}</td><td>${fmt.num(r.prev)}</td>
        <td class="${cls(r.last-r.prev)}">${r.prev!=null?(r.last-r.prev>0?"+":"")+fmt.num(r.last-r.prev):"—"}</td>
        <td>${esc(r.date)}${r.id==="CPALTT01USM657N"?"（停更）":""}</td></tr>`).join("")}</tbody></table></div>
      ${srcLine("FRED (Federal Reserve Bank of St. Louis) · 更新於 "+fmt.date(d.updated_at),"snap","每日快照")}`;
    makeSortable(el);
  }
};

/* ---------- sentiment & news ---------- */
FD.pages.sentiment = {
  title:"情緒與新聞", sub:"VIX 家族 · 恐懼貪婪 · 預測市場 · 財經新聞",
  async render(el){
    el.innerHTML=`
    <div class="grid g4" id="sentKpi"><div class="loading">載入情緒指標…</div></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>VIX 期限結構</h3><p class="sub">VIX9D / VIX / VIX3M（短端高於長端 = 近期恐慌）</p>
        <div id="vixTerm" class="chart sm"></div><div id="vixTermSrc"></div></div>
      <div class="card"><h3>VIX 與 SKEW 歷史</h3><p class="sub">波動率與尾部風險定價（CBOE）</p>
        <div id="vixHist" class="chart sm"></div><div id="vixHistSrc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>加密貨幣恐懼貪婪指數</h3><p class="sub">Alternative.me · 近 1 年</p>
        <div id="fngChart" class="chart sm"></div><div id="fngSrc"></div></div>
      <div class="card"><h3>預測市場熱門事件</h3><p class="sub">Polymarket 24 小時成交量排行（機率 = 市場定價）</p>
        <div id="polyBox" class="loading">載入 Polymarket…</div></div>
    </div>
    <h2 class="sectionTitle">財經新聞</h2>
    <div class="card"><div id="newsFull" class="loading">載入新聞…</div></div>`;
    try{
      const d=await localJSON("cboe.json");
      const S=n=>d.series[n]?.values.at(-1), D=n=>d.series[n]?.dates.at(-1);
      const fng=await fetchJSON("https://api.alternative.me/fng/?limit=365",{ttl:600000}).catch(()=>null);
      const f0=fng?.data?.[0];
      $("#sentKpi").innerHTML=[
        ["VIX 恐慌指數",S("VIX"),"#c7c7cc",D("VIX")],["VVIX（VIX 的波動）",S("VVIX"),"#9a9aa0",D("VVIX")],
        ["SKEW 尾部風險",S("SKEW"),"#3a3a3c",D("SKEW")],
        ["加密恐懼貪婪",f0?+f0.value:null,"#6e6e73",f0?.value_classification||""],
      ].map(([name,v,color,note])=>`<div class="card kpi" style="--kc:${color}">
        <div class="label"><span>${name}</span></div>
        <div class="value">${v!=null?fmt.num(v,1):"—"}</div>
        <div class="delta" style="color:var(--faint)">${esc(note)}</div></div>`).join("");
      const term=[["VIX9D",S("VIX9D")],["VIX",S("VIX")],["VIX3M",S("VIX3M")]];
      echart($("#vixTerm"),{xAxis:{type:"category",data:term.map(t=>t[0]),...AXIS},
        yAxis:{type:"value",scale:true,...AXIS},
        series:[{type:"line",data:term.map(t=>t[1]),smooth:true,symbolSize:9,
          lineStyle:{width:3,color:"#c7c7cc"},itemStyle:{color:"#c7c7cc"},
          label:{show:true,color:"#111214",formatter:p=>fmt.num(p.value,1)},
          areaStyle:{color:"rgba(244,114,182,.12)"}}]});
      $("#vixTermSrc").innerHTML=srcLine("CBOE · 最新 "+D("VIX"),"snap","每日快照");
      echart($("#vixHist"),{legend:{textStyle:{color:"#767a7e"},top:0},
        xAxis:{type:"time",...AXIS},
        yAxis:[{type:"value",scale:true,...AXIS},{type:"value",scale:true,...AXIS}],
        dataZoom:[{type:"inside"}],grid:{left:8,right:8,top:34,bottom:30,containLabel:true},
        series:[["VIX","#c7c7cc",0],["SKEW","#3a3a3c",1]].map(([n,c,ax])=>({
          name:n,type:"line",showSymbol:false,yAxisIndex:ax,
          lineStyle:{width:1.6,color:c},itemStyle:{color:c},
          data:d.series[n].dates.map((dt,i)=>[dt,d.series[n].values[i]])}))});
      $("#vixHistSrc").innerHTML=srcLine("CBOE 每日指數 CSV · 更新於 "+fmt.date(d.updated_at),"snap","每日快照");
      if(fng){
        const pts=fng.data.map(x=>[+x.timestamp*1000,+x.value]).reverse();
        echart($("#fngChart"),{xAxis:{type:"time",...AXIS},
          yAxis:{type:"value",min:0,max:100,...AXIS},
          visualMap:{show:false,pieces:[{lte:25,color:"#f6465d"},{gt:25,lte:45,color:"#6e6e73"},
            {gt:45,lte:55,color:"#3a3a3c"},{gt:55,lte:75,color:"#a3e635"},{gt:75,color:"#0ecb81"}]},
          series:[{type:"line",data:pts,showSymbol:false,smooth:true,lineStyle:{width:2},
            areaStyle:{opacity:.12},
            markLine:{silent:true,symbol:"none",label:{color:"#767a7e"},
              lineStyle:{color:"#d8d9da",type:"dashed"},
              data:[{yAxis:25,name:"極度恐懼"},{yAxis:75,name:"極度貪婪"}]}}]});
        $("#fngSrc").innerHTML=srcLine("Alternative.me · 今日 "+f0.value+"（"+f0.value_classification+"）","live","每日更新");
      }
    }catch(e){ $("#sentKpi").innerHTML=`<div class="err">情緒資料載入失敗：${esc(e.message)}</div>`; }
    try{
      const mk=await fetchJSON("https://gamma-api.polymarket.com/markets?limit=14&active=true&closed=false&order=volume24hr&ascending=false",{ttl:300000});
      $("#polyBox").innerHTML=mk.map(m=>{
        let prices=[]; try{ prices=JSON.parse(m.outcomePrices||"[]"); }catch(e){}
        const p=prices[0]!=null? +prices[0]*100 : null;
        return `<div class="newsItem"><a href="https://polymarket.com/market/${esc(m.slug)}" target="_blank" rel="noopener">${esc(m.question)}</a>
          <div class="meter"><i style="width:${p??0}%"></i></div>
          <small>Yes 機率 <b class="num">${p!=null?p.toFixed(1)+"%":"—"}</b> · 24h 成交 ${fmt.money(+m.volume24hr||0)} · 到期 ${esc((m.endDate||"").slice(0,10))}</small></div>`;
      }).join("")+srcLine("Polymarket Gamma API","live","即時查詢");
    }catch(e){ $("#polyBox").innerHTML=`<div class="err">Polymarket 載入失敗：${esc(e.message)}</div>`; }
    loadNews($("#newsFull"), 30);
  }
};

/* ---------- sources ---------- */
FD.pages.sources = {
  title:"資料來源與方法", sub:"每個數字從哪來、多久更新、限制是什麼",
  async render(el){
    const meta=await localJSON("meta.json").catch(()=>null);
    const rows=[
      ["Yahoo Finance","台股/美股/ETF/全球指數/期貨/外匯/殖利率報價與歷史日線（含還原權息 adjclose）","GitHub Actions 定時快照（免費排程可能延遲）、每日歷史更新","非官方端點；盤中價可能延遲；期貨為連續合約，換月有跳空"],
      ["Binance 公開 API","加密貨幣現貨全市場、K 線、深度、合約資金費率與未平倉","瀏覽器 REST 查詢快照（深度每20秒）","USDT 交易對口徑"],
      ["CoinGecko","加密總市值、市占率、幣種排行與類別","瀏覽器查詢（快取 5 分鐘）","免費額度有限，尖峰可能暫時失敗"],
      ["DefiLlama","DeFi TVL、DEX 成交量、穩定幣流通量、收益池","瀏覽器查詢","來源約每小時更新一次"],
      ["Alternative.me","加密貨幣恐懼貪婪指數","瀏覽器查詢","每日更新"],
      ["Deribit","BTC/ETH 選擇權隱含波動率 DVOL","瀏覽器查詢","—"],
      ["Hyperliquid","永續合約全市場資金費率與未平倉","瀏覽器查詢","—"],
      ["mempool.space","BTC 手續費、區塊高度、算力","瀏覽器查詢","—"],
      ["FRED","總經、殖利率、信用利差、金融情勢（聖路易聯準銀行）","GitHub Actions 每日快照","公布本身有落後；YoY 由指數計算"],
      ["U.S. Treasury","每日公債殖利率曲線、聯邦債務","Actions 每日快照 / 瀏覽器查詢","營業日更新"],
      ["CBOE","VIX 家族與 SKEW 全歷史日線","GitHub Actions 每日快照","盤後更新"],
      ["TWSE 證交所","台股全市場收盤、PE/PB/殖利率","GitHub Actions 每小時及13:43、14:43盤後補抓（排程可能延遲）","同日正式收盤優先；估值非同日則另標示日期，無資料留白，上櫃另由 Yahoo 呈現"],
      ["Frankfurter (ECB)","交叉匯率矩陣","瀏覽器查詢","ECB 參考匯率，每營業日更新，無台幣"],
      ["CFTC","期貨交易人持倉報告 COT","瀏覽器查詢","每週五公布"],
      ["Polymarket","預測市場機率與成交量","瀏覽器查詢","市場定價，非事實"],
      ["RSS 新聞","MarketWatch / BBC / Fed / CNBC 頭條","Actions 定時快照（免費排程可能延遲）","僅標題與摘要，版權屬原媒體"],
    ];
    el.innerHTML=`
    <div class="card aiBox"><h3>資料正確性原則</h3>
      <ul>
        <li>每個區塊都標示<b>來源</b>與<b>資料時間</b>，並以徽章區分即時 / 延遲 / 快照。</li>
        <li>抓不到資料時顯示錯誤與上次成功時間，<b>不用模擬或假造數字</b>。</li>
        <li>回測使用已完成、通過品質檢查的還原權息價格（adjclose），訊號於收盤產生、<b>隔日開盤</b>執行，避免未來函數；交易成本可調。</li>
        <li>AI 評分與市場解讀為<b>透明規則式計算</b>（公式寫在頁面上），不是黑箱預測。</li>
        <li>目前追蹤 ${FD.universe.length} 個 Yahoo 標的 + Binance 全市場加密貨幣；資料管線最後執行：${meta?fmt.date(meta.updated_at):"—"}（台北）。</li>
      </ul></div>
    <div class="card" style="margin-top:14px"><div class="tblWrap">
      <table style="min-width:760px"><thead><tr><th>來源</th><th>用途</th><th>更新方式</th><th>限制</th></tr></thead>
      <tbody>${rows.map(r=>`<tr>${r.map((c,i)=>`<td class="${i===0?"name":""}" style="text-align:left;white-space:normal;font-family:var(--font)">${i===0?"<b>"+esc(c)+"</b>":esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>
    <div class="card" style="margin-top:14px"><h3>設計參考</h3>
      <p class="sub">版面與圖表概念參考 GitHub 高星開源專案（僅借鑑設計概念，未複製程式碼）：OpenBB 金融終端、shadcn-admin / Tabler 分類導航、Grafana 面板來源標示、QuantStats 回測報告版式。圖表庫：ECharts（Apache-2.0）、TradingView Lightweight Charts（Apache-2.0）。</p></div>`;
  }
};

/* ---------- asset detail ---------- */
async function renderAsset(el, sym){
  const version=FD.routeVersion;
  const row=FD.bySym[sym];
  if(!row){
    /* TWSE full-market code without stored history */
    el.innerHTML=`<div class="card"><h3>${esc(sym)}</h3>
      <p class="sub">此標的不在精選追蹤清單內，沒有歷史 K 線資料。</p>
      <p>台股全市場收盤與估值可在 <a href="#/stocks">股市 → 台股全市場排行</a> 查看；
      如需把這檔加入追蹤清單（含回測），跟 Winter 說一聲即可。</p></div>`;
    return;
  }
  const q=FD.quotes[sym];
  el.innerHTML=`
  <div class="detailHead">
    <div><h2 style="margin:0;font-size:24px">${esc(row.name)} <small style="color:var(--faint);font-size:14px">${esc(sym)} · ${CAT[row.cat].name} / ${esc(row.sub)}</small></h2>
      <div class="price">${q?fmt.num(q.price):"—"} <small style="font-size:14px;color:var(--muted)">${esc(row.ccy)}</small>
      <span class="${cls(q?.chgPct)}" style="font-size:17px">${q?fmt.pct(q.chgPct):""}</span></div><small class="sub">${esc(quoteStatus(q,row))}</small></div>
    <div class="controls" style="margin:0">
      <button class="btn ghost" onclick="location.hash='#/backtest?sym=${encodeURIComponent(sym)}'">🧪 用這檔回測</button>
      <button class="btn ghost" onclick="history.back()">← 返回</button>
    </div>
  </div>
  <div class="grid g3">
    <div class="card span2"><h3>K 線圖</h3>
      <div class="tabs" id="tfTabs"></div>
      <div id="assetChart" class="chart lg"></div>
      <div id="assetSrc"></div></div>
    <div class="card"><h3>🤖 AI 綜合評分</h3><p class="sub">趨勢 42 + 動量 30 + RSI 13 + 波動 15（規則式）</p>
      <div id="aiScoreBox" class="loading">計算中…</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>技術指標</h3><div id="techBox" class="loading">計算中…</div></div>
    <div class="card"><h3>績效與風險（歷史）</h3><div id="perfBox" class="loading">計算中…</div></div>
  </div>
  <div class="card" style="margin-top:14px"><h3>同分類標的</h3>
    ${quoteTable(symsOf(row.cat,row.sub).filter(s=>s!==sym).slice(0,14))}</div>`;
  makeSortable(el);
  let hist;
  try{ hist=await loadHistory(sym); }
  catch(e){ if(version===FD.routeVersion) $("#assetChart").innerHTML=`<div class="err">歷史資料載入失敗：${esc(e.message)}</div>`; return; }
  if(version!==FD.routeVersion)return;
  /* adj may start with nulls (missing adjclose); trim to first valid bar */
  const firstAdj=hist.adj.findIndex(x=>x!=null);
  if(firstAdj>0) for(const k of ["dates","o","h","l","c","adj","v"])
    hist[k]=hist[k].slice(firstAdj);
  const c=hist.adj, dates=hist.dates;
  $("#assetSrc").innerHTML=srcLine(`Yahoo Finance 已完成日線（還原權息）· ${dates[0]} ~ ${dates.at(-1)} · 共 ${dates.length} 根 · 排除異常／未完成 ${hist.quality?.rejected||0}/${hist.quality?.incomplete||0} 根（可能有缺口）${hist.quality?.official_dates?.length?" · 近期正式 OHLC/量：TWSE":""}`,"snap","每日快照");
  /* timeframe tabs: slice history */
  const tfs=[["6M",126],["1Y",252],["3Y",756],["5Y",1260],["全部",99999]];
  const drawTF=(label,n)=>{
    subTabs($("#tfTabs"),tfs.map(t=>[t[0],t[0]]),label,id=>drawTF(id,tfs.find(t=>t[0]===id)[1]));
    const s=Math.max(0,dates.length-n);
    const D=dates.slice(s), O=hist.o.slice(s), H=hist.h.slice(s), L=hist.l.slice(s),
          C=hist.c.slice(s), V=hist.v.slice(s);
    const ratio=C.map((x,i)=>x? c[s+i]/x : 1);
    const adjO=O.map((x,i)=>x*ratio[i]), adjH=H.map((x,i)=>x*ratio[i]), adjL=L.map((x,i)=>x*ratio[i]);
    const up=getComputedStyle(document.body).getPropertyValue("--up").trim();
    const dn=getComputedStyle(document.body).getPropertyValue("--down").trim();
    const ma20=IND.sma(c,20).slice(s), ma60=IND.sma(c,60).slice(s);
    const boll=IND.boll(c).up.slice(s), bollDn=IND.boll(c).dn.slice(s);
    echart($("#assetChart"),{
      legend:{textStyle:{color:"#767a7e",fontSize:11},top:0,data:["K線","MA20","MA60","布林上軌","布林下軌"]},
      xAxis:{type:"category",data:D,...AXIS,axisLabel:{...AXIS.axisLabel,hideOverlap:true}},
      yAxis:[{type:"value",scale:true,...AXIS},{type:"value",scale:true,splitLine:{show:false},axisLabel:{show:false}}],
      dataZoom:[{type:"inside",xAxisIndex:[0,1]},{type:"slider",height:18,bottom:0,borderColor:"#d8d9da",
        fillerColor:"rgba(0,0,0,.08)",textStyle:{color:"#767a7e"}}],
      grid:{left:8,right:14,top:36,bottom:46,containLabel:true},
      series:[
        {name:"成交量",type:"bar",yAxisIndex:1,xAxisIndex:0,
         data:V.map((v,i)=>({value:v,itemStyle:{color:(c[s+i]>=(c[s+i-1]??c[s+i])?up:dn)+"55"}}))},
        {name:"K線",type:"candlestick",data:D.map((_,i)=>[adjO[i],c[s+i],adjL[i],adjH[i]]),
         itemStyle:{color:up,color0:dn,borderColor:up,borderColor0:dn}},
        {name:"MA20",type:"line",data:ma20,showSymbol:false,lineStyle:{width:1.4,color:"#3a3a3c"},itemStyle:{color:"#3a3a3c"}},
        {name:"MA60",type:"line",data:ma60,showSymbol:false,lineStyle:{width:1.4,color:"#9a9aa0"},itemStyle:{color:"#9a9aa0"}},
        {name:"布林上軌",type:"line",data:boll,showSymbol:false,lineStyle:{width:1,color:"#c7c7cc",type:"dashed"},itemStyle:{color:"#c7c7cc"}},
        {name:"布林下軌",type:"line",data:bollDn,showSymbol:false,lineStyle:{width:1,color:"#c7c7cc",type:"dashed"},itemStyle:{color:"#c7c7cc"}},
      ]});
  };
  drawTF("1Y",252);
  /* AI score */
  const ratioEligible=row.ccy!=="%"&&row.cat!=="futures"&&c.every(x=>Number.isFinite(x)&&x>0);
  const sc=ratioEligible?aiScore(c):null;
  if(!sc) $("#aiScoreBox").innerHTML=`<div class="sub">${ratioEligible?"有效日線不足，無法評分":"殖利率／期貨連續合約或非正價格不適用一般報酬評分"}</div>`;
  if(sc){
    const label=sc.total>=70?"偏強":sc.total>=55?"中性偏強":sc.total>=45?"中性":sc.total>=30?"中性偏弱":"偏弱";
    $("#aiScoreBox").innerHTML=`
      <div class="scoreRing"><div class="scoreNum">${sc.total}</div>
        <div><b>${label}</b><div style="color:var(--muted);font-size:12.5px">趨勢 ${sc.trend}/42 · 動量 ${sc.mom}/30<br>RSI ${sc.rsi}（${sc.rsiScore}/13）· 年化波動 ${sc.vol}%（${sc.volScore}/15）</div></div></div>
      <div class="meter"><i style="width:${sc.total}%"></i></div>
      <div class="statGrid" style="margin-top:14px">
        <div class="stat"><small>近1月報酬</small><b class="${cls(sc.mom1)}">${fmt.pct(sc.mom1,1)}</b></div>
        <div class="stat"><small>近3月報酬</small><b class="${cls(sc.mom3)}">${fmt.pct(sc.mom3,1)}</b></div>
        <div class="stat"><small>近6月報酬</small><b class="${cls(sc.mom6)}">${fmt.pct(sc.mom6,1)}</b></div>
      </div>
      ${sc.notes.length?`<p class="sub" style="margin-top:10px">⚠️ ${sc.notes.map(esc).join("；")}</p>`:""}
      <p class="sub" style="margin-top:10px">評分只描述目前趨勢/動量/波動狀態，不是漲跌預測。</p>`;
  }
  /* technicals */
  const last=c.at(-1);
  const macd=IND.macd(c), rsi=IND.rsi(c).at(-1), atr=IND.atr(hist.h,hist.l,hist.c).at(-1);
  const sma=v=>IND.sma(c,v).at(-1), ema=v=>IND.ema(c,v).at(-1);
  const tech=[["MA20",sma(20)],["MA60",sma(60)],["MA120",sma(120)],["MA240",sma(240)],
    ["EMA12",ema(12)],["EMA26",ema(26)],["RSI(14)",rsi],
    ["MACD DIF",macd.dif.at(-1)],["MACD Signal",macd.sig.at(-1)],["MACD Hist",macd.hist.at(-1)],
    ["ATR(14)",atr],["ATR %",ratioEligible&&atr&&hist.c.at(-1)>0?atr/hist.c.at(-1)*100:null]];
  $("#techBox").innerHTML=`<div class="statGrid">${tech.map(([n,v])=>`
    <div class="stat"><small>${n}</small><b>${v!=null?fmt.num(v):"—"}</b>
    ${v!=null&&v!==0&&ratioEligible&&(/^MA\d/.test(n)||n.startsWith("EMA"))?`<small class="${cls(last-v)}">價格${last>v?"高於":"低於"} ${fmt.pct((last/v-1)*100,1)}</small>`:""}</div>`).join("")}</div>`;
  /* performance */
  if(!ratioEligible){$("#perfBox").innerHTML=`<div class="sub">利率及期貨連續合約僅供價格走勢參考，不以價格比值當作可投資報酬；需另建合約換月、保證金或債券現金流模型。</div>`;return;}
  const perfs=[["近1週",5],["近1月",21],["近3月",63],["近6月",126],["近1年",252],["近3年",756],["近5年",1260]]
    .map(([n,d])=>[n,IND.perf(c,d)]);
  const years=(Date.parse(dates.at(-1))-Date.parse(dates[0]))/31557600000;
  const yrs=years.toFixed(1);
  const cagr=years>=1&&c[0]>0&&c.at(-1)>0? (Math.pow(c.at(-1)/c[0],1/years)-1)*100 : null;
  $("#perfBox").innerHTML=`<div class="statGrid">
    ${perfs.map(([n,v])=>`<div class="stat"><small>${n}</small><b class="${cls(v)}">${fmt.pct(v,1)}</b></div>`).join("")}
    <div class="stat"><small>年化報酬（${yrs}年）</small><b class="${cls(cagr)}">${fmt.pct(cagr,1)}</b></div>
    <div class="stat"><small>年化波動率</small><b>${fmt.num(IND.vol(c,252),1)}%</b></div>
    <div class="stat"><small>歷史最大回撤</small><b class="down">${fmt.pct(IND.maxDD(c),1)}</b></div>
    <div class="stat"><small>52週高 / 低</small><b>${q?.hi52?fmt.num(q.hi52):"—"} / ${q?.lo52?fmt.num(q.lo52):"—"}</b></div>
    </div>`;
}


/* ---------- 真實 / 計算 / 模擬 panel classification ---------- */
const PANEL_TAGS=[
  [/跨資產網絡|流動光點|吸積盤/, "sim", "模擬"],
  [/深度回測|回測結果|參數敏感度|權益曲線|績效指標|交易明細|月報酬|年度報酬|報酬分布|滾動|回撤|水下|績效摘要/, "sim", "模擬"],
  [/AI |AI解讀|AI 評分|技術指標|績效與風險|市場廣度|分類動能|貨幣強弱|排行|熱力圖|交叉匯率|評分|年增率|聯邦債務|交易人持倉|COT/, "calc", "計算"],
];
function tagPanels(root){
  $$(".card", root||document).forEach(card=>{
    const h=card.querySelector("h3");
    if(!h || h.querySelector(".dtag")) return;
    /* navigation / explainer cards carry no data: do not tag as 真實 */
    if(card.classList.contains("catCard")) return;
    if(/資料正確性原則|設計參考/.test(h.textContent)) return;
    const title=h.textContent;
    let kind="real", label="真實";
    for(const [re,k,l] of PANEL_TAGS){ if(re.test(title)){ kind=k; label=l; break; } }
    const tag=document.createElement("span");
    tag.className="dtag "+kind; tag.textContent=label;
    tag.title=kind==="real"?"資料直接來自公開 API / 官方來源":
              kind==="calc"?"由真實資料計算衍生（公式/規則式）":
              "模擬或裝飾效果，不代表即時真實數據";
    h.appendChild(tag);
  });
  $$(".kpi", root||document).forEach(card=>{
    const label=card.querySelector(".label");
    if(!label || label.querySelector(".dtag")) return;
    const sim=!!card.closest("#btResults");
    const calc=!sim && /年增率/.test(label.textContent);  /* e.g. CPI YoY */
    const tag=document.createElement("span");
    tag.className="dtag "+(sim?"sim":calc?"calc":"real");
    tag.textContent=sim?"模擬":calc?"計算":"真實";
    tag.title=sim?"回測模擬結果，不代表即時真實數據":
              calc?"由真實資料計算衍生（公式/規則式）":
              "資料直接來自公開 API / 官方來源";
    label.appendChild(tag);
  });
}
new MutationObserver(()=>tagPanels($("#page"))).observe(document.getElementById("page"),{childList:true,subtree:true});

/* ---------- navigation & router ---------- */
const NAV=[
  ["市場",[["overview","總覽","🏠","#111214"],["stocks","股市","📈","#3a3a3c"],
           ["crypto","加密貨幣","₿","#6e6e73"],["bonds","債券利率","🏦","#9a9aa0"],
           ["futures","期貨商品","🛢️","#3a3a3c"],["fx","外匯","💱","#55555a"]]],
  ["分析",[["macro","總經指標","🏛️","#2c2c2e"],["sentiment","情緒新聞","🧭","#c7c7cc"],
           ["backtest","深度回測","🧪","#111214"]]],
  ["其他",[["sources","資料來源","📚","#767a7e"]]],
];
function buildNav(){
  $("#nav").innerHTML=NAV.map(([group,items])=>
    `<div class="navGroup">${group}</div>`+items.map(([id,name,icon,color])=>
      `<a href="#/${id}" data-page="${id}"><span class="dot" style="background:${color}"></span>${icon} ${name}</a>`).join("")
  ).join("");
  $("#bottomNav").innerHTML=NAV.flatMap(g=>g[1]).map(([id,name,icon])=>
    `<a href="#/${id}" data-page="${id}"><span class="ic">${icon}</span>${name}</a>`).join("");
}
async function route(keepScroll=false){
  const version=++FD.routeVersion;
  const savedY=keepScroll? window.scrollY : 0;
  disposeCharts();
  const hash=location.hash.replace(/^#\//,"")||"overview";
  const [path,qs]=hash.split("?");
  const params=new URLSearchParams(qs||"");
  const [pageId,arg]=path.split("/");
  $$("#nav a,#bottomNav a").forEach(a=>a.classList.toggle("active",a.dataset.page===pageId));
  const el=$("#page");
  if(!keepScroll) window.scrollTo({top:0});
  try{
    if(pageId==="asset"&&arg){
      const sym=decodeURIComponent(arg);
      const row=FD.bySym[sym];
      $("#pageTitle").textContent=row?row.name:sym;
      $("#pageSub").textContent=row?`${sym} · ${CAT[row.cat].name} / ${row.sub}`:"個股資料";
      el.innerHTML=`<div class="loading">載入 ${esc(sym)}…</div>`;
      await renderAsset(el,sym);
    }else{
      const page=FD.pages[pageId]||FD.pages.overview;
      $("#pageTitle").textContent=page.title;
      $("#pageSub").textContent=page.sub||"";
      el.innerHTML=`<div class="loading">載入中…</div>`;
      await page.render(el,params);
    }
  }catch(e){
    if(version!==FD.routeVersion)return;
    el.innerHTML=`<div class="err">頁面載入失敗：${esc(e.message)}<br>請重新整理，或稍後再試。</div>`;
    console.error(e);
  }
  if(version!==FD.routeVersion)return;
  makeSortable(el);
  if(keepScroll) window.scrollTo({top:savedY});
}
window.addEventListener("hashchange",()=>route());
window.addEventListener("resize",()=>FD.charts.forEach(c=>{try{c.resize()}catch(e){}}));

/* ---------- tape, clock, search ---------- */
async function buildTape(){
  const picks=["^TWII","2330.TW","^GSPC","^IXIC","NVDA","^VIX","GC=F","CL=F","TWD=X","^TNX","ES=F","0050.TW"];
  let items=picks.map(s=>{const r=FD.bySym[s],q=FD.quotes[s];
    return q?`<span title="${esc(quoteStatus(q,r))}"><b>${esc(r.name)}</b> ${fmt.num(q.price)} <i class="${cls(q.chgPct)}" style="font-style:normal">${fmt.pct(q.chgPct)}</i></span>`:"";}).join("");
  try{
    const d=await fetchJSON("https://data-api.binance.vision/api/v3/ticker/24hr?symbols="+encodeURIComponent('["BTCUSDT","ETHUSDT","SOLUSDT"]'),{ttl:60000});
    items+=d.map(x=>`<span><b>${x.symbol.replace("USDT","")}</b> ${fmt.num(+x.lastPrice)} <i class="${cls(+x.priceChangePercent)}" style="font-style:normal">${fmt.pct(+x.priceChangePercent)}</i></span>`).join("");
  }catch(e){}
  $("#tapeInner").innerHTML=items+items;
}
function tickClock(){
  const now=new Date();
  const tw=now.toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false});
  const ny=now.toLocaleString("en-US",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hour12:false});
  $("#clock").innerHTML=`台北 <b>${tw}</b><br>紐約 ${ny} · 快照 ${FD.quotesAt?fmt.ago(FD.quotesAt):"—"}${snapshotWarning(FD.quotesAt)}`;
}
function buildSearch(){
  $$(".searchBox").forEach(boxWrap=>{
    const input=boxWrap.querySelector("input"), box=boxWrap.querySelector(".searchResults");
    if(!input||!box) return;
    input.addEventListener("input",()=>{
      const q=input.value.trim().toLowerCase();
      if(q.length<1){ box.style.display="none"; return; }
      const hits=FD.universe.filter(r=>r.sym.toLowerCase().includes(q)||r.name.toLowerCase().includes(q)).slice(0,10);
      const cryptoHits=["BTC","ETH","SOL","BNB","XRP","DOGE","ADA","LINK","SUI","AVAX"]
        .filter(x=>x.toLowerCase().includes(q)).map(x=>({sym:x+"USDT",name:x+" 加密貨幣",cat:"crypto"}));
      const all=[...hits,...cryptoHits];
      box.innerHTML=all.length? all.map(r=>`<button data-sym="${esc(r.sym)}" data-cat="${r.cat}">
        <span><b>${esc(r.name)}</b> <small>${esc(r.sym)}</small></span>
        <small>${CAT[r.cat]?.name||""}</small></button>`).join("")
        : `<button disabled>找不到「${esc(input.value)}」</button>`;
      box.style.display="block";
      $$("button[data-sym]",box).forEach(b=>b.onclick=()=>{
        box.style.display="none"; input.value="";
        location.hash=b.dataset.cat==="crypto"? "#/crypto" : "#/asset/"+encodeURIComponent(b.dataset.sym);
      });
    });
    document.addEventListener("click",e=>{ if(!e.target.closest(".searchBox")) box.style.display="none"; });
  });
}


/* ---------- entry screen ---------- */
function initEntry(){
  const entry=$("#entry");
  const deepLink=location.hash && location.hash!=="#/overview" && location.hash!=="#/";
  if(deepLink || (new URLSearchParams(location.search).get("cover")!=="1" && sessionStorage.getItem("fd-entered")==="1")){ entry.remove(); return; }
  entry.hidden=false;
  const now=new Date();
  const wd=now.toLocaleDateString("en-US",{timeZone:"Asia/Taipei",weekday:"long"}).toUpperCase();
  $("#entryWeekday").textContent=wd;
  $("#entryDate").textContent=now.toLocaleDateString("en-GB",{timeZone:"Asia/Taipei",day:"2-digit",month:"long",year:"numeric"}).toUpperCase()+" · TAIPEI";
  const chip=(name,sym)=>{
    const q=FD.quotes[sym]; if(!q) return "";
    return `<div class="entryChip"><small>${name} <span class="dtag real">真實</span></small><b>${fmt.num(q.price)}</b><span class="${cls(q.chgPct)}">${fmt.pct(q.chgPct)}</span></div>`;
  };
  $("#entryChips").innerHTML=chip("加權指數","^TWII")+chip("S&P 500","^GSPC")+chip("台積電","2330.TW")+chip("VIX","^VIX");
  fetchJSON("https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT",{ttl:60000})
    .then(d=>{ const c=$("#entryChips");
      if(c&&document.body.contains(c)) c.innerHTML+=`<div class="entryChip"><small>BTC / USDT <span class="dtag real">真實</span></small><b>${fmt.num(+d.lastPrice)}</b><span class="${cls(+d.priceChangePercent)}">${fmt.pct(+d.priceChangePercent)}</span></div>`;
    }).catch(()=>{});
  /* accretion disk canvas */
  const cv=$("#entryCanvas"), ctx=cv.getContext("2d");
  const DPR=Math.min(window.devicePixelRatio||1,2);
  let W,H,stars=[],parts=[];
  function resize(){ W=innerWidth; H=innerHeight; cv.width=W*DPR; cv.height=H*DPR;
    ctx.setTransform(DPR,0,0,DPR,0,0);
    stars=Array.from({length:150},()=>({x:Math.random()*W,y:Math.random()*H,r:Math.random()*1.3+.3,a:Math.random()*.7+.15}));
    parts=Array.from({length:340},()=>({a:Math.random()*6.29,rad:0.72+Math.random()*0.62,
      sp:0.0016+Math.random()*0.004,sz:Math.random()*1.9+.5,hue:Math.random()}));
  }
  resize(); window.addEventListener("resize",resize);
  let t=0,raf;
  function frame(){
    if(!document.body.contains(cv)){ cancelAnimationFrame(raf); return; }
    t+=0.016;
    ctx.fillStyle="#000"; ctx.fillRect(0,0,W,H);
    stars.forEach(s=>{ ctx.globalAlpha=s.a*(0.7+0.3*Math.sin(t*2+s.x));
      ctx.fillStyle="#fff"; ctx.beginPath(); ctx.arc(s.x,s.y,s.r,0,6.29); ctx.fill(); });
    ctx.globalAlpha=1;
    const cx=W*0.72, cy=H*0.46, R=Math.min(W,H)*0.34;
    const glow=ctx.createRadialGradient(cx,cy,R*0.4,cx,cy,R*2.1);
    glow.addColorStop(0,"rgba(255,140,30,.30)"); glow.addColorStop(.5,"rgba(255,90,10,.10)");
    glow.addColorStop(1,"rgba(0,0,0,0)");
    ctx.fillStyle=glow; ctx.fillRect(0,0,W,H);
    /* disk particles (elliptical orbits) */
    parts.forEach(p=>{ p.a+=p.sp*(1.6-p.rad*0.6);
      const x=cx+Math.cos(p.a)*R*p.rad*1.55, y=cy+Math.sin(p.a)*R*p.rad*0.42+R*0.18;
      const front=Math.sin(p.a)>0;
      ctx.fillStyle=p.hue>0.82?"#fff3e0":(p.hue>0.45?"#ffb35c":"#ff7a1a");
      ctx.globalAlpha=front?0.95:0.35;
      ctx.shadowColor="#ff8c1e"; ctx.shadowBlur=front?9:3;
      ctx.beginPath(); ctx.arc(x,y,p.sz,0,6.29); ctx.fill(); });
    ctx.globalAlpha=1; ctx.shadowBlur=0;
    /* black hole + photon ring */
    ctx.fillStyle="#000"; ctx.beginPath(); ctx.arc(cx,cy,R*0.62,0,6.29); ctx.fill();
    ctx.strokeStyle="rgba(255,190,110,.95)"; ctx.lineWidth=2.6;
    ctx.shadowColor="#ffa03c"; ctx.shadowBlur=26;
    ctx.beginPath(); ctx.arc(cx,cy,R*0.64,Math.PI*0.95,Math.PI*2.05); ctx.stroke();
    ctx.strokeStyle="rgba(255,140,40,.75)"; ctx.lineWidth=5;
    ctx.beginPath(); ctx.ellipse(cx,cy+R*0.18,R*1.5,R*0.4,0,0.12,Math.PI-0.12); ctx.stroke();
    ctx.shadowBlur=0;
    raf=requestAnimationFrame(frame);
  }
  raf=requestAnimationFrame(frame);
  $("#entryBtn").onclick=()=>{
    sessionStorage.setItem("fd-entered","1");
    entry.classList.add("hide");
    setTimeout(()=>entry.remove(),750);
  };
}

/* ---------- init ---------- */
(async function init(){
  buildNav();
  if(localStorage.getItem("fd-color")==="intl") document.body.classList.add("intl");
  const syncColor=()=>{ $("#colorMode").textContent=
    document.body.classList.contains("intl")?"綠漲紅跌":"紅漲綠跌"; };
  syncColor();
  $("#colorToggle").onclick=()=>{
    document.body.classList.toggle("intl");
    localStorage.setItem("fd-color",document.body.classList.contains("intl")?"intl":"tw");
    syncColor(); route();
  };
  try{
    const [uni,quotes]=await Promise.all([localJSON("universe.json"),localJSON("quotes.json")]);
    FD.universe=uni.items; FD.quotes=quotes.quotes; FD.quotesAt=quotes.updated_at;
    FD.universe.forEach(r=>FD.bySym[r.sym]=r);
    $("#sideStatus").innerHTML=`追蹤 ${FD.universe.length} 個標的<br>快照 ${fmt.date(FD.quotesAt)}${snapshotWarning(FD.quotesAt)}<br>各標的時間另標示（台北）`;
  }catch(e){
    $("#sideStatus").textContent="行情資料載入失敗，請重新整理";
    console.error(e);
  }
  buildSearch(); buildTape(); tickClock(); initEntry();
  setInterval(tickClock,30000);
  setInterval(buildTape,120000);
  /* re-fetch the quotes snapshot every 5 min and re-render the current
     page in place (snapshot itself updates on the Actions schedule) */
  setInterval(async()=>{
    try{
      const quotes=await fetchJSON("data/quotes.json?cb="+Date.now(),{ttl:0});
      FD.quotes=quotes.quotes; FD.quotesAt=quotes.updated_at;
      $("#sideStatus").innerHTML=`追蹤 ${FD.universe.length} 個標的<br>快照 ${fmt.date(FD.quotesAt)}${snapshotWarning(FD.quotesAt)}<br>各標的時間另標示（台北）`;
      buildTape(); tickClock();
      if(!document.querySelector("#entry") && !location.hash.startsWith("#/backtest")) route(true);
    }catch(e){ console.warn("quotes refresh failed",e); }
  },300000);
  route();
})();
