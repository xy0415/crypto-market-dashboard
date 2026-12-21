/* Deep backtest engine: multi-asset, multi-strategy, full risk analytics.
   Signals are computed at close t-1 and applied to return t (no lookahead).
   Prices are dividend-adjusted (Yahoo adjclose / Binance spot close). */
"use strict";
const BT = { mode:"single", result:null };

async function btLoadSeries(sym){
  if(sym.endsWith("USDT") && !FD.bySym[sym]){
    const key="bt:"+sym;
    if(FD.cache.has(key)) return FD.cache.get(key).data;
    let all=[], start=Date.UTC(2017,0,1);
    for(let i=0;i<5;i++){
      const kl=await FD.fetchJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=1d&limit=1000&startTime=${start}`,{ttl:3600000,timeout:20000});
      if(!kl.length) break;
      all=all.concat(kl);
      start=kl.at(-1)[0]+86400000;
      if(kl.length<1000) break;
    }
    const data={sym,name:sym.replace("USDT","")+" 加密貨幣",ppy:365,
      dates:all.map(k=>new Date(k[0]).toISOString().slice(0,10)),
      c:all.map(k=>+k[4]), adj:all.map(k=>+k[4]), rawC:all.map(k=>+k[4]),
      o:all.map(k=>+k[1]),h:all.map(k=>+k[2]),l:all.map(k=>+k[3]),v:all.map(k=>+k[5])};
    FD.cache.set(key,{at:Date.now(),data});
    return data;
  }
  const h=await FD.loadHistory(sym);
  /* trim leading bars whose adjclose is missing (null) */
  const first=h.adj.findIndex(x=>x!=null);
  const cut=first>0? first:0;
  const sl=a=>a.slice(cut);
  return {...h, dates:sl(h.dates), o:sl(h.o), h:sl(h.h), l:sl(h.l),
          v:sl(h.v), adj:sl(h.adj), rawC:sl(h.c), c:sl(h.adj), ppy:252};
}

/* ---------- strategy position generators (pos[i] = exposure during day i) ---------- */
function btPositions(strategy, s, p, longShort){
  const c=s.c, n=c.length, pos=Array(n).fill(0);
  const dir=x=> longShort? x : Math.max(0,x);
  if(strategy==="buyhold"){ pos.fill(1); return pos; }
  if(strategy==="sma"||strategy==="ema"){
    const f=(strategy==="sma"?FD.IND.sma:FD.IND.ema)(c,p.fast);
    const sl=(strategy==="sma"?FD.IND.sma:FD.IND.ema)(c,p.slow);
    for(let i=1;i<n;i++) if(f[i-1]!=null&&sl[i-1]!=null) pos[i]=dir(f[i-1]>sl[i-1]?1:-1);
    return pos;
  }
  if(strategy==="momentum"){
    for(let i=1;i<n;i++){ const j=i-1-p.lookback;
      if(j>=0) pos[i]=dir(c[i-1]/c[j]-1>0?1:-1); }
    return pos;
  }
  if(strategy==="rsi"){
    const r=FD.IND.rsi(c,p.rsiN);
    let state=0;
    for(let i=1;i<n;i++){ const v=r[i-1];
      if(v!=null){ if(v<p.rsiLow) state=1; else if(v>p.rsiHigh) state=longShort?-1:0; }
      pos[i]=state; }
    return pos;
  }
  if(strategy==="donchian"){
    /* restore h/l to the adjusted scale via adj/close ratio before comparing */
    const adjH=s.h.map((x,i)=>s.rawC?.[i]? x*c[i]/s.rawC[i] : x);
    const adjL=s.l.map((x,i)=>s.rawC?.[i]? x*c[i]/s.rawC[i] : x);
    let state=0;
    for(let i=1;i<n;i++){ const j=i-1;
      if(j>=p.donN){
        const hi=Math.max(...adjH.slice(j-p.donN,j)), lo=Math.min(...adjL.slice(j-p.donN,j));
        if(c[j]>hi) state=1; else if(c[j]<lo) state=longShort?-1:0;
      }
      pos[i]=state; }
    return pos;
  }
  if(strategy==="bollinger"){
    const b=FD.IND.boll(c,p.bollN,2);
    let state=0;
    for(let i=1;i<n;i++){ const j=i-1;
      if(b.mid[j]!=null){
        if(c[j]<b.dn[j]) state=1;
        else if(c[j]>b.up[j]) state=longShort?-1:0;
        else if(state===1&&c[j]>b.mid[j]) state=0;
        else if(state===-1&&c[j]<b.mid[j]) state=0;
      }
      pos[i]=state; }
    return pos;
  }
  if(strategy==="voltarget"){
    const r=FD.IND.returns(c);
    for(let i=1;i<n;i++){
      const win=r.slice(Math.max(1,i-30),i).filter(x=>x!=null);
      if(win.length<20){ pos[i]=1; continue; }
      const m=win.reduce((a,b)=>a+b,0)/win.length;
      const sd=Math.sqrt(win.reduce((a,b)=>a+(b-m)**2,0)/(win.length-1))*Math.sqrt(s.ppy||252);
      pos[i]=Math.min(2, Math.max(0.1,(p.volTarget/100)/sd));
    }
    return pos;
  }
  return pos;
}

/* ---------- metrics ---------- */
function btMetrics(dates, rets, benchRets, ppy=252){
  const n=rets.length;
  let eq=1, peak=1, mdd=0, mddStart=0, peakIdx=0, ddDur=0, curDD=0;
  const equity=[1], dd=[0];
  rets.forEach((r,i)=>{ eq*=1+r; equity.push(eq);
    if(eq>peak){peak=eq;peakIdx=i;curDD=0;} else curDD++;
    ddDur=Math.max(ddDur,curDD);
    const d=eq/peak-1; dd.push(d); if(d<mdd){mdd=d;mddStart=peakIdx;} });
  const years=n/ppy;
  const total=eq-1;
  const cagr=Math.pow(eq,1/years)-1;
  const mean=rets.reduce((a,b)=>a+b,0)/n;
  const sd=Math.sqrt(rets.reduce((a,b)=>a+(b-mean)**2,0)/(n-1));
  const downside=rets.filter(r=>r<0);
  const dsd=Math.sqrt(downside.reduce((a,b)=>a+b*b,0)/n);
  const sharpe=sd? mean/sd*Math.sqrt(ppy):0;
  const sortino=dsd? mean/dsd*Math.sqrt(ppy):0;
  const sorted=[...rets].sort((a,b)=>a-b);
  const var95=sorted[Math.floor(n*0.05)];
  const cvar=sorted.slice(0,Math.max(1,Math.floor(n*0.05))).reduce((a,b)=>a+b,0)/Math.max(1,Math.floor(n*0.05));
  const skew=sd? rets.reduce((a,b)=>a+((b-mean)/sd)**3,0)/n:0;
  const kurt=sd? rets.reduce((a,b)=>a+((b-mean)/sd)**4,0)/n-3:0;
  const ulcer=Math.sqrt(dd.reduce((a,b)=>a+b*b,0)/dd.length);
  /* monthly / yearly */
  const monthly={}, yearly={};
  dates.forEach((d,i)=>{ const m=d.slice(0,7), y=d.slice(0,4);
    monthly[m]=(monthly[m]??1)*(1+rets[i]); yearly[y]=(yearly[y]??1)*(1+rets[i]); });
  Object.keys(monthly).forEach(k=>monthly[k]-=1);
  Object.keys(yearly).forEach(k=>yearly[k]-=1);
  const mVals=Object.values(monthly);
  let beta=null, alpha=null, corr=null;
  if(benchRets && benchRets.length===n){
    const bm=benchRets.reduce((a,b)=>a+b,0)/n;
    const cov=rets.reduce((a,r,i)=>a+(r-mean)*(benchRets[i]-bm),0)/(n-1);
    const bvar=benchRets.reduce((a,r)=>a+(r-bm)**2,0)/(n-1);
    beta=bvar?cov/bvar:null;
    alpha=beta!=null?(mean-beta*bm)*ppy:null;
    corr=sd&&bvar? cov/(sd*Math.sqrt(bvar)):null;
  }
  return {equity,dd,total,cagr,vol:sd*Math.sqrt(ppy),sharpe,sortino,
    calmar:mdd?cagr/Math.abs(mdd):0,mdd,ddDur,monthly,yearly,
    bestDay:Math.max(...rets),worstDay:Math.min(...rets),
    bestMonth:Math.max(...mVals),worstMonth:Math.min(...mVals),
    winDays:rets.filter(r=>r>0).length/n,var95,cvar,skew,kurt,ulcer,
    recovery:mdd?total/Math.abs(mdd):0,beta,alpha,corr,years};
}
function btTrades(dates,pos,rets){
  const trades=[]; let entry=null;
  for(let i=0;i<pos.length;i++){
    const cur=pos[i], prev=i?pos[i-1]:0;
    if(cur!==prev){
      if(entry && prev!==0){
        trades.push({...entry,exit:dates[i],ret:entry.eq-1});
        entry=null;
      }
      if(cur!==0) entry={entry:dates[i],dir:cur>0?"多":"空",eq:1};
    }
    if(entry) entry.eq*=1+rets[i];
  }
  if(entry) trades.push({...entry,exit:dates.at(-1)+"（未平倉）",ret:entry.eq-1});
  return trades;
}
function btRunSingle(s, strategy, p, opts){
  const startIdx=s.dates.findIndex(d=>d>=opts.from);
  const endIdx=s.dates.reduce((acc,d,i)=>d<=opts.to?i:acc,0);
  if(startIdx<0||endIdx<=startIdx) throw new Error("選定期間內資料不足");
  /* indicators warm up on the full history; performance is only
     measured inside the selected period */
  const posFull=btPositions(strategy,s,p,opts.longShort);
  const assetRetsFull=s.c.map((x,i)=>i?x/s.c[i-1]-1:0);
  const cost=opts.costBps/10000;
  const dates=s.dates.slice(startIdx,endIdx+1);
  const pos=posFull.slice(startIdx,endIdx+1);
  const rets=[], bench=[];
  for(let i=startIdx+1;i<=endIdx;i++){
    let r=posFull[i]*assetRetsFull[i]-Math.abs(posFull[i]-posFull[i-1])*cost;
    if(strategy==="buyhold"&&i===startIdx+1) r-=cost;  /* one entry cost */
    rets.push(r); bench.push(assetRetsFull[i]);
  }
  const ppy=s.ppy||252;
  const m=btMetrics(dates.slice(1),rets,bench,ppy);
  const bm=btMetrics(dates.slice(1),bench,null,ppy);
  const continuous=strategy==="voltarget";
  const trades=continuous? [] : btTrades(dates,pos,[0,...rets]);
  const wins=trades.filter(t=>t.ret>0), losses=trades.filter(t=>t.ret<=0);
  return {dates:dates.slice(1),rets,bench,pos:pos.slice(1),m,bm,trades,ppy,
    benchLabel:"買入持有基準",
    tradeNote:continuous? "連續調倉，不計交易筆數":null,
    exposure:pos.filter(x=>x!==0).length/pos.length,
    winRate:trades.length?wins.length/trades.length:0,
    avgWin:wins.length?wins.reduce((a,t)=>a+t.ret,0)/wins.length:0,
    avgLoss:losses.length?losses.reduce((a,t)=>a+t.ret,0)/losses.length:0,
    profitFactor:losses.length&&losses.reduce((a,t)=>a+t.ret,0)!==0?
      wins.reduce((a,t)=>a+t.ret,0)/Math.abs(losses.reduce((a,t)=>a+t.ret,0)):null,
    capital:opts.capital};
}

/* ---------- portfolio backtest ---------- */
async function btRunPortfolio(syms, mode, p, opts){
  const series=await Promise.all(syms.map(btLoadSeries));
  const maps=series.map(s=>Object.fromEntries(s.dates.map((d,i)=>[d,s.c[i]])));
  /* keep full common history for indicator warm-up; measure only the
     selected period */
  const allDates=series[0].dates.filter(d=>maps.every(m=>m[d]!=null));
  const prices=maps.map(m=>allDates.map(d=>m[d]));
  const assetRets=prices.map(c=>c.map((x,i)=>i?x/c[i-1]-1:0));
  const startIdx=allDates.findIndex(d=>d>=opts.from);
  const endIdx=allDates.reduce((acc,d,i)=>d<=opts.to?i:acc,0);
  if(startIdx<0||endIdx<=startIdx) throw new Error("選定期間內資料不足");
  const dates=allDates.slice(startIdx,endIdx+1);
  const k=syms.length;
  let weights=Array(k).fill(1/k);
  const rets=[], bench=[];
  let lastMonth=allDates[startIdx].slice(0,7);
  const cost=opts.costBps/10000;
  for(let i=startIdx+1;i<=endIdx;i++){
    const month=allDates[i].slice(0,7);
    if(month!==lastMonth){
      lastMonth=month;
      let target;
      if(mode==="equal") target=Array(k).fill(1/k);
      else if(mode==="momentum"){
        const scores=prices.map(c=>c[i-1]/c[Math.max(0,i-1-p.lookback)]-1);
        const order=scores.map((v,j)=>[v,j]).sort((a,b)=>b[0]-a[0]);
        target=Array(k).fill(0);
        order.slice(0,Math.min(p.topN,k)).forEach(([,j])=>target[j]=1/Math.min(p.topN,k));
      }else{ /* inverse vol */
        const vols=assetRets.map(r=>{ const win=r.slice(i-60,i);
          const m=win.reduce((a,b)=>a+b,0)/win.length;
          return Math.sqrt(win.reduce((a,b)=>a+(b-m)**2,0)/Math.max(1,win.length-1))||0.01; });
        const inv=vols.map(v=>1/v), sum=inv.reduce((a,b)=>a+b,0);
        target=inv.map(v=>v/sum);
      }
      const turnover=target.reduce((a,w,j)=>a+Math.abs(w-weights[j]),0);  /* both sides charged */
      weights=target;
      rets.push(weights.reduce((a,w,j)=>a+w*assetRets[j][i],0)-turnover*cost);
    }else{
      rets.push(weights.reduce((a,w,j)=>a+w*assetRets[j][i],0));
    }
    bench.push(assetRets.reduce((a,r)=>a+r[i]/k,0));
    /* drift weights */
    const grown=weights.map((w,j)=>w*(1+assetRets[j][i]));
    const sum=grown.reduce((a,b)=>a+b,0);
    if(sum>0) weights=grown.map(w=>w/sum);
  }
  const ppy=series.every(s=>s.ppy===365)? 365:252;
  const m=btMetrics(dates.slice(1),rets,bench,ppy);
  const bm=btMetrics(dates.slice(1),bench,null,ppy);
  return {dates:dates.slice(1),rets,bench,m,bm,trades:[],exposure:1,ppy,
    benchLabel:"等權重每日再平衡基準",tradeNote:null,
    winRate:m.winDays,avgWin:0,avgLoss:0,profitFactor:null,capital:opts.capital,
    finalWeights:weights,syms};
}

/* ---------- UI ---------- */
const BT_STRATEGIES=[
  ["buyhold","買入持有"],["sma","均線交叉 SMA"],["ema","均線交叉 EMA"],
  ["momentum","動量"],["rsi","RSI 均值回歸"],["donchian","Donchian 突破"],
  ["bollinger","布林通道回歸"],["voltarget","波動率目標"],
];
FD.pages.backtest = {
  title:"深度回測", sub:"多資產 · 多策略 · 含成本 · 隔日執行避免未來函數",
  async render(el, params){
    const preset=params?.get("sym")||"2330.TW";
    const cryptoOpts=["BTC","ETH","SOL","BNB","XRP","DOGE","ADA","LINK","SUI","AVAX"]
      .map(s=>`<option value="${s}USDT">${s} 加密貨幣</option>`).join("");
    const groups={};
    FD.universe.forEach(r=>{ (groups[FD.CAT[r.cat].name]??=[]).push(r); });
    const assetOpts=Object.entries(groups).map(([g,rows])=>
      `<optgroup label="${g}">${rows.map(r=>
        `<option value="${esc(r.sym)}" ${r.sym===preset?"selected":""}>${esc(r.name)} (${esc(r.sym)})</option>`).join("")}</optgroup>`).join("")
      +`<optgroup label="加密貨幣">${cryptoOpts}</optgroup>`;
    el.innerHTML=`
    <div class="tabs" id="btModeTabs"></div>
    <div class="card">
      <div id="btSingle">
        <div class="controls">
          <label>標的 <select id="btSym" style="max-width:280px">${assetOpts}</select></label>
          <label>策略 <select id="btStrategy">${BT_STRATEGIES.map(([id,n])=>`<option value="${id}">${n}</option>`).join("")}</select></label>
          <label>方向 <select id="btDir"><option value="long">只做多</option><option value="both">多空雙向</option></select></label>
        </div>
        <div class="controls" id="btParams"></div>
      </div>
      <div id="btPortfolio" style="display:none">
        <div class="controls">
          <label>組合方式 <select id="btPortMode">
            <option value="equal">等權重月再平衡</option>
            <option value="momentum">動量輪動（每月選強勢）</option>
            <option value="invvol">逆波動加權</option></select></label>
          <label>動量回看(日) <input type="number" id="btLookback" value="126" min="21" max="504" style="width:80px"></label>
          <label>持有檔數 <input type="number" id="btTopN" value="3" min="1" max="10" style="width:64px"></label>
        </div>
        <div class="controls" id="btBaskets"></div>
        <div id="btAssetPick" style="display:flex;flex-wrap:wrap;gap:7px;margin:8px 0"></div>
      </div>
      <div class="controls">
        <label>起始 <input type="date" id="btFrom" value="2016-01-01"></label>
        <label>結束 <input type="date" id="btTo" value="${new Date().toISOString().slice(0,10)}"></label>
        <label>初始資金 <input type="number" id="btCapital" value="1000000" min="1000" step="10000" style="width:120px"></label>
        <label>交易成本(bps) <input type="number" id="btCost" value="10" min="0" max="200" style="width:70px"></label>
        <button class="btn" id="btRun">▶ 執行回測</button>
        <span id="btStatus" style="color:var(--muted);font-size:13px"></span>
      </div>
      <p class="sub" style="margin:0">資料：Yahoo 還原權息日線 / Binance 現貨日線。指標以完整歷史暖機、只在選定期間計績效；訊號於收盤產生、隔日報酬執行；成本依部位變化（turnover）雙邊計算，買入持有收一次進場成本。夏普/Sortino 以無風險利率 = 0 計算；加密貨幣年化因子 365、其餘 252。期貨為連續合約，換月跳空未調整，請留意。</p>
    </div>
    <div id="btResults"></div>`;
    const paramDefs={
      buyhold:[], sma:[["fast","快線",20,2,120],["slow","慢線",60,5,400]],
      ema:[["fast","快線",12,2,120],["slow","慢線",26,5,400]],
      momentum:[["lookback","回看天數",126,5,504]],
      rsi:[["rsiN","RSI 週期",14,2,50],["rsiLow","超賣買入",30,5,50],["rsiHigh","超買賣出",70,50,95]],
      donchian:[["donN","通道天數",55,5,250]],
      bollinger:[["bollN","布林週期",20,5,60]],
      voltarget:[["volTarget","目標年化波動%",20,5,80]],
    };
    const drawParams=()=>{
      const st=$("#btStrategy").value;
      $("#btParams").innerHTML=(paramDefs[st]||[]).map(([id,name,val,min,max])=>
        `<label>${name} <input type="number" id="btP_${id}" value="${val}" min="${min}" max="${max}" style="width:76px"></label>`).join("")
        || `<span style="color:var(--muted);font-size:13px">此策略無參數</span>`;
    };
    $("#btStrategy").onchange=drawParams; drawParams();
    /* portfolio asset picker */
    const baskets={
      "台股核心":["2330.TW","2317.TW","2454.TW","2881.TW","0050.TW","0056.TW"],
      "美股科技":["AAPL","MSFT","NVDA","AMZN","GOOGL","META","AVGO","TSLA"],
      "全球資產配置":["SPY","EFA","EEM","TLT","GLD","VNQ","BTCUSDT"],
      "股債平衡":["SPY","QQQ","TLT","IEF","GLD","0050.TW"],
      "商品與避險":["GC=F","SI=F","CL=F","HG=F","ZW=F","DX-Y.NYB"],
    };
    let picked=new Set(baskets["全球資產配置"]);
    const pickPool=[...FD.universe.map(r=>r.sym),"BTCUSDT","ETHUSDT","SOLUSDT"];
    const drawPick=()=>{
      $("#btAssetPick").innerHTML=[...picked].map(s=>
        `<button class="btn ghost" data-rm="${esc(s)}" style="padding:5px 11px;font-size:12.5px">${esc(FD.bySym[s]?.name||s)} ✕</button>`).join("")
        +`<select id="btAdd" style="background:var(--bg2);border:1px solid var(--line2);border-radius:9px;padding:6px">
           <option value="">＋ 加入標的…</option>
           ${pickPool.filter(s=>!picked.has(s)).map(s=>`<option value="${esc(s)}">${esc(FD.bySym[s]?.name||s)} (${esc(s)})</option>`).join("")}
          </select>`;
      $$("#btAssetPick [data-rm]").forEach(b=>b.onclick=()=>{picked.delete(b.dataset.rm);drawPick();});
      $("#btAdd").onchange=e=>{ if(e.target.value){picked.add(e.target.value);drawPick();} };
    };
    $("#btBaskets").innerHTML=Object.keys(baskets).map(n=>
      `<button class="btn ghost" data-basket="${n}" style="padding:6px 13px;font-size:13px">${n}</button>`).join("");
    $$("#btBaskets [data-basket]").forEach(b=>b.onclick=()=>{picked=new Set(baskets[b.dataset.basket]);drawPick();});
    drawPick();
    const setMode=m=>{
      BT.mode=m;
      FD.subTabs($("#btModeTabs"),[["single","單一資產策略"],["portfolio","投資組合回測"]],m,setMode);
      $("#btSingle").style.display=m==="single"?"":"none";
      $("#btPortfolio").style.display=m==="portfolio"?"":"none";
    };
    setMode("single");
    $("#btRun").onclick=async()=>{
      const btn=$("#btRun"), status=$("#btStatus");
      btn.disabled=true; status.textContent="載入歷史資料並計算中…";
      try{
        const opts={from:$("#btFrom").value,to:$("#btTo").value,
          capital:+$("#btCapital").value||1000000,costBps:+$("#btCost").value||0,
          longShort:$("#btDir").value==="both"};
        let result, title;
        if(BT.mode==="single"){
          const sym=$("#btSym").value, strategy=$("#btStrategy").value;
          const p={};
          (paramDefs[strategy]||[]).forEach(([id])=>p[id]=+$("#btP_"+id).value);
          const s=await btLoadSeries(sym);
          result=btRunSingle(s,strategy,p,opts);
          title=`${FD.bySym[sym]?.name||sym} · ${BT_STRATEGIES.find(x=>x[0]===strategy)[1]}`;
          result.sweepSym=sym; result.sweepStrategy=strategy;
        }else{
          const syms=[...picked];
          if(syms.length<2) throw new Error("投資組合至少選 2 個標的");
          const p={lookback:+$("#btLookback").value||126,topN:+$("#btTopN").value||3};
          result=await btRunPortfolio(syms,$("#btPortMode").value,p,opts);
          title=`投資組合（${syms.length} 檔）· ${$("#btPortMode").selectedOptions[0].textContent}`;
        }
        BT.result=result;
        status.textContent=`完成：${result.dates[0]} ~ ${result.dates.at(-1)}，共 ${result.dates.length} 個交易日`;
        renderBtResults($("#btResults"),result,title,opts);
      }catch(e){
        status.textContent="";
        $("#btResults").innerHTML=`<div class="err">回測失敗：${esc(e.message)}</div>`;
      }finally{ btn.disabled=false; }
    };
    /* auto-run once with preset */
    $("#btRun").click();
  }
};

function renderBtResults(el, r, title, opts){
  const fmt=FD.fmt, cls=FD.cls, m=r.m, bm=r.bm;
  const pc=(x,d=1)=>x==null?"—":fmt.pct(x*100,d);
  const finalCap=r.capital*(1+m.total);
  const kpis=[
    ["總報酬",pc(m.total),m.total],["年化報酬 CAGR",pc(m.cagr),m.cagr],
    ["期末資金",fmt.num(finalCap,0),m.total],["夏普比率",fmt.num(m.sharpe,2),m.sharpe],
    ["Sortino",fmt.num(m.sortino,2),m.sortino],["最大回撤",pc(m.mdd),-1],
    ["年化波動",pc(m.vol),null],["Calmar",fmt.num(m.calmar,2),m.calmar],
  ];
  const rows=[
    ["總報酬",pc(m.total),pc(bm.total)],["年化報酬 CAGR",pc(m.cagr),pc(bm.cagr)],
    ["年化波動率",pc(m.vol),pc(bm.vol)],["夏普比率",fmt.num(m.sharpe,2),fmt.num(bm.sharpe,2)],
    ["Sortino 比率",fmt.num(m.sortino,2),fmt.num(bm.sortino,2)],
    ["Calmar 比率",fmt.num(m.calmar,2),fmt.num(bm.calmar,2)],
    ["最大回撤",pc(m.mdd),pc(bm.mdd)],
    ["最長回撤期（交易日）",m.ddDur,bm.ddDur],
    ["Ulcer 指數",fmt.num(m.ulcer*100,2)+"%",fmt.num(bm.ulcer*100,2)+"%"],
    ["Recovery Factor",fmt.num(m.recovery,2),fmt.num(bm.recovery,2)],
    ["最佳單日 / 最差單日",pc(m.bestDay,2)+" / "+pc(m.worstDay,2),pc(bm.bestDay,2)+" / "+pc(bm.worstDay,2)],
    ["最佳月 / 最差月",pc(m.bestMonth)+" / "+pc(m.worstMonth),pc(bm.bestMonth)+" / "+pc(bm.worstMonth)],
    ["上漲天數比例",pc(m.winDays),pc(bm.winDays)],
    ["日 VaR 95%",pc(m.var95,2),pc(bm.var95,2)],
    ["日 CVaR 95%",pc(m.cvar,2),pc(bm.cvar,2)],
    ["偏態 Skew",fmt.num(m.skew,2),fmt.num(bm.skew,2)],
    ["超額峰態 Kurtosis",fmt.num(m.kurt,2),fmt.num(bm.kurt,2)],
    ["Beta（對基準）",m.beta!=null?fmt.num(m.beta,2):"—","1.00"],
    ["年化 Alpha",m.alpha!=null?pc(m.alpha):"—","—"],
    ["與基準相關性",m.corr!=null?fmt.num(m.corr,2):"—","1.00"],
    ["曝險比例",pc(r.exposure,0),"100%"],
    ["交易次數",r.tradeNote||r.trades.length||"—","—"],
    ["交易勝率",r.trades.length?pc(r.winRate,0):"—","—"],
    ["平均獲利 / 平均虧損",r.trades.length?pc(r.avgWin)+" / "+pc(r.avgLoss):"—","—"],
    ["盈虧比 Profit Factor（各筆報酬加總比）",r.profitFactor!=null?fmt.num(r.profitFactor,2):"—","—"],
  ];
  el.innerHTML=`
  <h2 class="sectionTitle">${esc(title)} <small>${r.dates[0]} ~ ${r.dates.at(-1)} · ${m.years.toFixed(1)} 年 · 成本 ${opts.costBps} bps</small></h2>
  <div class="grid g4">${kpis.map(([n,v,sign])=>`
    <div class="card kpi" style="--kc:#111214"><div class="label"><span>${n}</span></div>
    <div class="value ${sign==null?"":cls(sign)}" style="font-size:21px">${v}</div></div>`).join("")}</div>
  <div class="card" style="margin-top:14px"><h3>權益曲線（log 尺度）</h3>
    <p class="sub">策略 vs ${esc(r.benchLabel||"基準")} · 初始資金 ${fmt.num(r.capital,0)}</p>
    <div id="btEquity" class="chart lg"></div></div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>回撤曲線（水下圖）</h3><div id="btDD" class="chart sm"></div></div>
    <div class="card"><h3>滾動 1 年夏普 / 波動率</h3><div id="btRoll" class="chart sm"></div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>月報酬熱力圖</h3><p class="sub">首尾月份可能為不完整期間</p><div id="btMonthly" class="chart"></div></div>
    <div class="card"><h3>年度報酬</h3><p class="sub">首尾年度可能為不完整期間</p><div id="btYearly" class="chart"></div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>日報酬分布</h3><p class="sub">含 VaR 95% 標記</p><div id="btDist" class="chart sm"></div></div>
    <div class="card"><h3>完整績效指標</h3>
      <div class="tblWrap"><table style="min-width:420px"><thead><tr><th>指標</th><th>策略</th><th>${esc(r.benchLabel||"基準")}</th></tr></thead>
      <tbody>${rows.map(x=>`<tr><td class="name">${x[0]}</td><td><b>${x[1]}</b></td><td style="color:var(--muted)">${x[2]}</td></tr>`).join("")}</tbody></table></div></div>
  </div>
  ${r.sweepStrategy==="sma"||r.sweepStrategy==="ema"?`
  <div class="card" style="margin-top:14px"><h3>參數敏感度掃描（快線 × 慢線 → 夏普比率）</h3>
    <p class="sub">整片都好 = 策略穩健；只有單點好 = 過度擬合警訊（參數掃描為樣本內結果，非樣本外驗證）</p>
    <div class="controls"><button class="btn ghost" id="btSweepBtn">執行參數掃描</button>
    <span id="btSweepStatus" style="color:var(--muted);font-size:13px"></span></div>
    <div id="btSweep" class="chart"></div></div>`:""}
  ${r.trades.length?`
  <div class="card" style="margin-top:14px"><h3>交易明細（最近 40 筆）</h3>
    <div class="tblWrap"><table class="sortable"><thead><tr><th>進場</th><th>方向</th><th>出場</th><th>報酬</th></tr></thead>
    <tbody>${[...r.trades].reverse().slice(0,40).map(t=>`<tr><td>${t.entry}</td>
      <td class="name">${t.dir}</td><td>${t.exit}</td><td>${FD.pill(t.ret*100)}</td></tr>`).join("")}</tbody></table></div></div>`:""}
  <p class="sub" style="margin-top:12px">回測限制：無風險利率 = 0；Profit Factor 為各筆交易報酬加總之比（非金額加權）；月/年首尾為不完整期間；參數掃描為樣本內結果。未計稅費與滑價（成本欄可自行調高模擬）、未計股息再投資稅、期貨連續合約換月跳空未調整、過去績效不代表未來。</p>`;
  FD.makeSortable(el);
  const up=getComputedStyle(document.body).getPropertyValue("--up").trim();
  const dn=getComputedStyle(document.body).getPropertyValue("--down").trim();
  const eqData=r.dates.map((d,i)=>[d,+(r.capital*m.equity[i+1]).toFixed(0)]);
  const benchEq=[1]; r.bench.forEach(x=>benchEq.push(benchEq.at(-1)*(1+x)));
  const benchData=r.dates.map((d,i)=>[d,+(r.capital*benchEq[i+1]).toFixed(0)]);
  FD.echart($("#btEquity"),{legend:{textStyle:{color:"#767a7e"},top:0},
    xAxis:{type:"time",...FD.AXIS},
    yAxis:{type:"log",...FD.AXIS,axisLabel:{...FD.AXIS.axisLabel,formatter:v=>fmt.vol(v)}},
    dataZoom:[{type:"inside"}],grid:{left:8,right:14,top:36,bottom:30,containLabel:true},
    series:[
      {name:"策略",type:"line",data:eqData,showSymbol:false,lineStyle:{width:2.4,color:"#111214"},
       itemStyle:{color:"#111214"},areaStyle:{color:"rgba(0,0,0,.10)"}},
      {name:r.benchLabel||"基準",type:"line",data:benchData,showSymbol:false,
       lineStyle:{width:1.6,color:"#767a7e",type:"dashed"},itemStyle:{color:"#767a7e"}},
    ]});
  FD.echart($("#btDD"),{xAxis:{type:"time",...FD.AXIS},
    yAxis:{type:"value",...FD.AXIS,axisLabel:{...FD.AXIS.axisLabel,formatter:"{value}%"}},
    dataZoom:[{type:"inside"}],grid:{left:8,right:14,top:16,bottom:30,containLabel:true},
    series:[{type:"line",data:r.dates.map((d,i)=>[d,+(m.dd[i+1]*100).toFixed(2)]),
      showSymbol:false,lineStyle:{width:1.6,color:"#f6465d"},itemStyle:{color:"#f6465d"},
      areaStyle:{color:"rgba(246,70,93,.18)"}}]});
  /* rolling */
  const rollSharpe=[],rollVol=[], ppy=r.ppy||252;
  for(let i=ppy;i<r.rets.length;i++){
    const win=r.rets.slice(i-ppy,i);
    const mean=win.reduce((a,b)=>a+b,0)/ppy;
    const sd=Math.sqrt(win.reduce((a,b)=>a+(b-mean)**2,0)/(ppy-1));
    rollSharpe.push([r.dates[i],+(sd?mean/sd*Math.sqrt(ppy):0).toFixed(2)]);
    rollVol.push([r.dates[i],+(sd*Math.sqrt(ppy)*100).toFixed(1)]);
  }
  FD.echart($("#btRoll"),{legend:{textStyle:{color:"#767a7e"},top:0},
    xAxis:{type:"time",...FD.AXIS},
    yAxis:[{type:"value",scale:true,...FD.AXIS},{type:"value",scale:true,...FD.AXIS}],
    dataZoom:[{type:"inside"}],grid:{left:8,right:8,top:34,bottom:30,containLabel:true},
    series:[
      {name:"滾動夏普",type:"line",data:rollSharpe,showSymbol:false,lineStyle:{width:2,color:"#111214"},itemStyle:{color:"#111214"}},
      {name:"滾動波動%",type:"line",data:rollVol,showSymbol:false,yAxisIndex:1,lineStyle:{width:1.6,color:"#3a3a3c"},itemStyle:{color:"#3a3a3c"}},
    ]});
  /* monthly heatmap */
  const years=[...new Set(Object.keys(m.monthly).map(k=>k.slice(0,4)))].sort();
  const heatData=[];
  Object.entries(m.monthly).forEach(([k,v])=>{
    heatData.push([+k.slice(5,7)-1, years.indexOf(k.slice(0,4)), +(v*100).toFixed(1)]);
  });
  FD.echart($("#btMonthly"),{
    tooltip:{formatter:p=>`${years[p.value[1]]}-${String(p.value[0]+1).padStart(2,"0")}：${fmt.pct(p.value[2],1)}`},
    xAxis:{type:"category",data:["1月","2月","3月","4月","5月","6月","7月","8月","9月","10月","11月","12月"],...FD.AXIS,splitLine:{show:false}},
    yAxis:{type:"category",data:years,...FD.AXIS,splitLine:{show:false}},
    visualMap:{min:-12,max:12,calculable:false,orient:"horizontal",left:"center",bottom:0,
      textStyle:{color:"#767a7e"},inRange:{color:[dn,"#eeeeef",up]}},
    grid:{left:8,right:14,top:10,bottom:52,containLabel:true},
    series:[{type:"heatmap",data:heatData,
      label:{show:true,fontSize:10,color:"#111214",formatter:p=>p.value[2]},
      itemStyle:{borderColor:"#f6f6f6",borderWidth:2,borderRadius:4}}]});
  const yEntries=Object.entries(m.yearly).sort();
  const yBench=Object.entries(bm.yearly);
  FD.echart($("#btYearly"),{legend:{textStyle:{color:"#767a7e"},top:0},
    xAxis:{type:"category",data:yEntries.map(x=>x[0]),...FD.AXIS},
    yAxis:{type:"value",...FD.AXIS,axisLabel:{...FD.AXIS.axisLabel,formatter:"{value}%"}},
    grid:{left:8,right:14,top:36,bottom:26,containLabel:true},
    series:[
      {name:"策略",type:"bar",data:yEntries.map(x=>({value:+(x[1]*100).toFixed(1),
        itemStyle:{color:x[1]>=0?up:dn,borderRadius:[4,4,0,0]}})),
       label:{show:true,position:"top",color:"#767a7e",fontSize:10,formatter:p=>p.value+"%"}},
      {name:"基準",type:"bar",data:yBench.map(x=>+(x[1]*100).toFixed(1)),
       itemStyle:{color:"rgba(139,150,173,.45)",borderRadius:[4,4,0,0]}},
    ]});
  /* distribution */
  const bins=Array(31).fill(0), lo=-0.075, width=0.005;
  r.rets.forEach(x=>{ const i=Math.floor((x-lo)/width);
    if(i>=0&&i<bins.length) bins[i]++; });
  FD.echart($("#btDist"),{
    xAxis:{type:"category",data:bins.map((_,i)=>((lo+i*width)*100).toFixed(1)+"%"),...FD.AXIS,
      axisLabel:{...FD.AXIS.axisLabel,interval:4,rotate:30}},
    yAxis:{type:"value",...FD.AXIS},
    grid:{left:8,right:14,top:16,bottom:44,containLabel:true},
    series:[{type:"bar",data:bins.map((v,i)=>({value:v,
      itemStyle:{color:(lo+i*width)>=0?up:dn,borderRadius:[3,3,0,0]}})),
      markLine:{silent:true,symbol:"none",label:{color:"#a11c2e",formatter:"VaR95"},
        lineStyle:{color:"#f6465d",type:"dashed"},
        data:[{xAxis:Math.max(0,Math.floor((m.var95-lo)/width))}]}}]});
  /* sweep */
  const sweepBtn=$("#btSweepBtn");
  if(sweepBtn) sweepBtn.onclick=async()=>{
    sweepBtn.disabled=true; $("#btSweepStatus").textContent="掃描中…";
    const s=await btLoadSeries(r.sweepSym);
    const fasts=[5,10,15,20,30,40,50], slows=[30,60,90,120,180,240,300];
    const data=[];
    for(const slow of slows) for(const fast of fasts){
      if(fast>=slow){ data.push([fasts.indexOf(fast),slows.indexOf(slow),null]); continue; }
      const res=btRunSingle(s,r.sweepStrategy,{fast,slow},opts);
      data.push([fasts.indexOf(fast),slows.indexOf(slow),+res.m.sharpe.toFixed(2)]);
    }
    FD.echart($("#btSweep"),{
      tooltip:{formatter:p=>`快線 ${fasts[p.value[0]]} / 慢線 ${slows[p.value[1]]}：夏普 ${p.value[2]??"—"}`},
      xAxis:{type:"category",data:fasts.map(f=>"快"+f),...FD.AXIS,splitLine:{show:false}},
      yAxis:{type:"category",data:slows.map(s2=>"慢"+s2),...FD.AXIS,splitLine:{show:false}},
      visualMap:{min:-0.2,max:1.4,calculable:false,orient:"horizontal",left:"center",bottom:0,
        textStyle:{color:"#767a7e"},inRange:{color:["#f6465d","#eeeeef","#111214"]}},
      grid:{left:8,right:14,top:10,bottom:52,containLabel:true},
      series:[{type:"heatmap",data,label:{show:true,fontSize:11,color:"#111214"},
        itemStyle:{borderColor:"#f6f6f6",borderWidth:2,borderRadius:4}}]});
    $("#btSweepStatus").textContent="掃描完成（同期間、同成本）";
    sweepBtn.disabled=false;
  };
}
