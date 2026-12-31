/* Signals use the previous close. Orders execute at the next open. */
"use strict";
const BT = { mode:"single", result:null };
const BT_DAY=86400000;

function btPositive(x){
  if(!Number.isFinite(x)||x<=0) throw new Error("價格或淨值無效，資金可能已耗盡");
  return x;
}
function btCheckSymbol(sym,row){
  if(/=F$|^\^(IRX|FVX|TNX|TYX)$/.test(sym)||row?.cat==="futures"||row?.ccy==="%"||row?.sub?.includes("殖利率"))
    throw new Error(sym+" 為期貨或殖利率，不支援投資報酬回測");
}
function btValidate(s){
  btCheckSymbol(s.sym,s);
  if(!s.dates.length||[s.o,s.c].some(a=>a?.length!==s.dates.length))
    throw new Error("日線資料不足或長度不符");
  let prev;
  s.dates.forEach((d,i)=>{
    const t=Date.parse(d);
    if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==d||
       (i&&(t<=prev||t-prev>(s.ppy===365?1:14)*BT_DAY)))
      throw new Error((s.sym||"")+" 日期重複、順序錯誤或日線缺漏 "+d);
    prev=t;
    btPositive(s.o[i]); btPositive(s.c[i]);
  });
  return s;
}
async function btLoadSeries(sym){
  const row=FD.bySym[sym];
  btCheckSymbol(sym,row);
  if(sym.endsWith("USDT")&&!row){
    const key="bt:"+sym, hit=FD.cache.get(key), now=Date.now();
    if(hit&&now-hit.at<3600000&&Math.floor(now/BT_DAY)===Math.floor(hit.at/BT_DAY)) return hit.data;
    const all=[];
    let start=Date.UTC(2017,0,1);
    while(start<now){
      const kl=await FD.fetchJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=1d&limit=1000&startTime=${start}`,{ttl:0,timeout:20000});
      if(!Array.isArray(kl)) throw new Error("日線格式錯誤");
      for(const k of kl){
        if(!Number.isSafeInteger(k[0])||k[0]%BT_DAY||k[0]<start||k[6]!==k[0]+BT_DAY-1)
          throw new Error("日線時間錯誤");
        if(k[6]<now) all.push(k);
      }
      if(kl.length<1000) break;
      start=kl.at(-1)[0]+BT_DAY;
    }
    const data=btValidate({sym,name:sym.replace("USDT","")+" 加密貨幣",ppy:365,ccy:"USDT",
      dates:all.map(k=>new Date(k[0]).toISOString().slice(0,10)),
      c:all.map(k=>+k[4]), adj:all.map(k=>+k[4]), rawC:all.map(k=>+k[4]),
      o:all.map(k=>+k[1]),h:all.map(k=>+k[2]),l:all.map(k=>+k[3]),v:all.map(k=>+k[5])});
    FD.cache.set(key,{at:now,data});
    return data;
  }
  const h=await FD.loadHistory(sym);
  const cut=h.adj.findIndex(x=>x!=null);
  if(cut<0) throw new Error("缺少還原收盤價");
  const sl=a=>a?.slice(cut);
  const rawC=sl(h.c), c=sl(h.adj);
  const o=sl(h.o)?.map((x,i)=>btPositive(x)*c[i]/btPositive(rawC[i]));
  return btValidate({...row,...h,sym,dates:sl(h.dates),o,h:sl(h.h),l:sl(h.l),
    v:sl(h.v),adj:c,rawC,c,ppy:252});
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
    if([s.h,s.l].some(a=>a?.length!==n||a.some(x=>!Number.isFinite(x)||x<=0))) throw new Error("高低價資料無效");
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
  if(n<2||dates.length!==n||!Number.isFinite(ppy)||ppy<=0||
     (benchRets&&(benchRets.length!==n||benchRets.some(x=>!Number.isFinite(x)||x<=-1))))
    throw new Error("報酬資料不足或無效");
  let eq=1, peak=1, mdd=0, ddDur=0, curDD=0;
  const equity=[1], dd=[0];
  rets.forEach((r,i)=>{ eq=btPositive(eq*(1+r)); equity.push(eq);
    if(eq>=peak){peak=eq;curDD=0;} else curDD++;
    ddDur=Math.max(ddDur,curDD);
    const d=eq/peak-1; dd.push(d); if(d<mdd){mdd=d;} });
  const years=btPositive((Date.parse(dates.at(-1))-Date.parse(dates[0]))/BT_DAY/365.2425);
  const total=eq-1;
  const annual=Math.expm1(Math.log(eq)/years);
  const cagr=Number.isFinite(annual*100)?annual:null;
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
  const result={equity,dd,total,cagr,vol:sd*Math.sqrt(ppy),sharpe,sortino,
    calmar:mdd&&cagr!=null?cagr/Math.abs(mdd):null,mdd,ddDur,monthly,yearly,
    bestDay:Math.max(...rets),worstDay:Math.min(...rets),
    bestMonth:Math.max(...mVals),worstMonth:Math.min(...mVals),
    winDays:rets.filter(r=>r>0).length/n,var95,cvar,skew,kurt,ulcer,
    recovery:mdd?total/Math.abs(mdd):0,beta,alpha,corr,years};
  if(Object.values(result).some(x=>typeof x==="number"&&!Number.isFinite(x)))
    throw new Error("績效數值超出範圍");
  return result;
}
function btRange(dates,opts){
  const start=dates.findIndex(d=>d>=opts.from), end=dates.findLastIndex(d=>d<=opts.to);
  if(start<0||end<=start) throw new Error("選定期間至少需要兩個交易日");
  const cost=opts.costBps/10000;
  if(!Number.isFinite(cost)||cost<0||cost>=1) throw new Error("交易成本無效");
  btPositive(opts.capital??1);
  return {start,end,cost,dates:dates.slice(start,end+1)};
}
function btRunSingle(s,strategy,p,opts){
  btValidate(s);
  const {start,end,cost,dates}=btRange(s.dates,opts);
  const pos=btPositions(strategy,s,p,opts.longShort).slice(start,end+1);
  const continuous=strategy==="voltarget";
  const rets=[], bench=[], trades=[];
  let held=0, trade=null;
  function finish(exit,open){
    trades.push({...trade,exit,open,ret:trade.eq-1});
    trade=null;
  }
  for(let i=start;i<=end;i++){
    const target=pos[i-start], gap=i===start?1:s.o[i]/s.c[i-1], day=s.c[i]/s.o[i];
    const overnight=btPositive(1+held*(gap-1));
    const atOpen=held*gap/overnight;
    const closing=atOpen*target<=0;
    const exit=closing?Math.abs(atOpen)*cost:0;
    const entry=closing?Math.abs(target)*cost:Math.abs(target-atOpen)*cost;
    const afterExit=btPositive(1-exit);
    const afterFees=btPositive(afterExit-entry);
    const intraday=btPositive(1+target*(day-1));
    rets.push(btPositive(overnight*afterFees*intraday)-1);
    bench.push((i===start?1-cost:gap)*day-1);
    if(!continuous){
      if(trade){
        trade.eq*=overnight*afterExit;
        if(closing) finish(s.dates[i],false);
      }
      if(target&&!trade) trade={entry:s.dates[i],dir:target>0?"多":"空",eq:1};
      if(trade) trade.eq=btPositive(trade.eq*(afterFees/afterExit)*intraday);
    }
    held=target*day/intraday;
  }
  if(trade) finish(dates.at(-1)+"（未平倉）",true);
  const ppy=s.ppy||252;
  const m=btMetrics(dates,rets,bench,ppy), bm=btMetrics(dates,bench,null,ppy);
  const closed=trades.filter(t=>!t.open);
  const wins=closed.filter(t=>t.ret>0), losses=closed.filter(t=>t.ret<0);
  const sum=a=>a.reduce((v,t)=>v+t.ret,0);
  return {dates,rets,bench,pos,m,bm,trades,ppy,rejected:s.quality?.rejected,closedCount:closed.length,
    benchLabel:"買入持有基準",tradeNote:continuous?"連續調倉，不計交易筆數":null,
    exposure:pos.filter(x=>x!==0).length/pos.length,
    winRate:closed.length?wins.length/closed.length:null,
    avgWin:wins.length?sum(wins)/wins.length:null,
    avgLoss:losses.length?sum(losses)/losses.length:null,
    profitFactor:losses.length?sum(wins)/-sum(losses):null,capital:opts.capital};
}

/* Monthly targets use only completed bars before the open. */
function btTarget(prices,returns,i,mode,p){
  const k=prices.length, equal=Array(k).fill(1/k);
  if(mode==="equal") return equal;
  if(mode==="momentum"){
    if(!Number.isInteger(p.lookback)||p.lookback<1||!Number.isInteger(p.topN)||p.topN<1)
      throw new Error("動量參數無效");
    if(i<=p.lookback) return equal;
    const order=prices.map((c,j)=>[c[i-1]/c[i-1-p.lookback],j]).sort((a,b)=>b[0]-a[0]);
    const n=Math.min(k,p.topN), target=Array(k).fill(0);
    order.slice(0,n).forEach(([,j])=>target[j]=1/n);
    return target;
  }
  if(i<21) return equal;
  const vols=returns.map(r=>{
    const win=r.slice(Math.max(1,i-60),i);
    const mean=win.reduce((a,b)=>a+b,0)/win.length;
    return Math.sqrt(win.reduce((a,b)=>a+(b-mean)**2,0)/(win.length-1));
  });
  if(vols.some(v=>!Number.isFinite(v)||v<1e-12)) return equal;
  const sum=vols.reduce((a,v)=>a+1/v,0);
  return vols.map(v=>1/v/sum);
}

async function btRunPortfolio(syms,mode,p,opts){
  if(syms.length<2||new Set(syms).size!==syms.length) throw new Error("請選至少兩檔不同標的");
  const series=await Promise.all(syms.map(btLoadSeries));
  const first=series[0], k=series.length;
  if(series.some(s=>!s.ccy||s.ccy!==first.ccy||s.ppy!==first.ppy))
    throw new Error("組合須使用相同幣別及交易日曆，未模擬匯兌");
  const from=series.map(s=>s.dates[0]).sort().at(-1);
  const to=series.map(s=>s.dates.at(-1)).sort()[0];
  const allDates=first.dates.filter(d=>d>=from&&d<=to&&d<=opts.to);
  const {start,end,cost,dates}=btRange(allDates,opts);
  const offsets=series.map(s=>s.dates.indexOf(allDates[0]));
  if(series.some((s,j)=>allDates.some((d,i)=>s.dates[offsets[j]+i]!==d)))
    throw new Error("交易日曆不一致或日線缺漏，無法合併");
  const prices=series.map((s,j)=>s.c.slice(offsets[j],offsets[j]+allDates.length));
  const returns=prices.map(c=>c.map((x,i)=>i?x/c[i-1]-1:0));
  function simulate(method){
    let weights=Array(k).fill(0);
    const rets=[];
    function drift(ratios){
      const grown=weights.map((w,j)=>w*ratios[j]);
      const factor=btPositive(grown.reduce((a,b)=>a+b,0));
      weights=grown.map(x=>x/factor);
      return factor;
    }
    for(let i=start;i<=end;i++){
      const opens=series.map((s,j)=>s.o[offsets[j]+i]);
      let factor=i===start?1:drift(opens.map((x,j)=>x/prices[j][i-1]));
      if(i===start||allDates[i].slice(0,7)!==allDates[i-1].slice(0,7)){
        const target=btTarget(prices,returns,i,method,p);
        const turnover=target.reduce((a,w,j)=>a+Math.abs(w-weights[j]),0);
        factor*=btPositive(1-cost*turnover);
        weights=target;
      }
      rets.push(factor*drift(opens.map((x,j)=>prices[j][i]/x))-1);
    }
    return {rets,weights};
  }
  const {rets,weights}=simulate(mode), bench=simulate("equal").rets, ppy=first.ppy;
  const m=btMetrics(dates,rets,bench,ppy), bm=btMetrics(dates,bench,null,ppy);
  return {dates,rets,bench,m,bm,trades:[],exposure:1,ppy,
    benchLabel:"等權重月再平衡基準",tradeNote:null,
    winRate:null,avgWin:null,avgLoss:null,profitFactor:null,capital:opts.capital,
    rejected:series.reduce((n,s)=>n+(s.quality?.rejected||0),0),finalWeights:weights,syms};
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
      <p class="sub" style="margin:0">資料：Yahoo 還原權息日線 / Binance 現貨日線。指標以完整歷史暖機、只在選定期間計績效；訊號於收盤產生、次一交易日開盤執行，隔夜損益歸原持倉；成本依部位變化（turnover）雙邊計算，買入持有收一次進場成本。夏普/Sortino 以無風險利率 = 0 計算；加密貨幣年化因子 365、其餘 252。期貨與殖利率不支援回測。指數及外匯僅模擬價格變動。組合限同幣別、同交易日曆，首日與每月首個開盤調倉，基準同樣計費。動量歷史不足、逆波動不足 20 筆報酬或波動為零時採等權。</p>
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
      "全球資產配置":["SPY","EFA","EEM","TLT","GLD","VNQ"],
      "股債平衡":["SPY","QQQ","TLT","IEF","GLD"],
      "商品與避險":["GLD","SLV","USO"],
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
          capital:+$("#btCapital").value,costBps:+$("#btCost").value,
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
        status.textContent=`完成：${result.dates[0]} ~ ${result.dates.at(-1)}，共 ${result.dates.length} 個交易日${result.rejected?`，排除異常資料 ${result.rejected} 筆，期間可能有缺口`:""}`;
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
  const finalCap=btPositive(r.capital*m.equity.at(-1));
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
    ["已平倉次數",r.tradeNote??r.closedCount??"—","—"],
    ["交易勝率",r.closedCount?pc(r.winRate,0):"—","—"],
    ["平均獲利 / 平均虧損",r.closedCount?pc(r.avgWin)+" / "+pc(r.avgLoss):"—","—"],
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
  <p class="sub" style="margin-top:12px">回測限制：無風險利率 = 0；Profit Factor 為各筆交易報酬加總之比（非金額加權）；月/年首尾為不完整期間；參數掃描為樣本內結果。未計稅費與滑價（成本欄可自行調高模擬）、未計股息再投資稅、未計借券與融資成本，空單每日開盤調整曝險、過去績效不代表未來。</p>`;
  FD.makeSortable(el);
  const up=getComputedStyle(document.body).getPropertyValue("--up").trim();
  const dn=getComputedStyle(document.body).getPropertyValue("--down").trim();
  const eqData=r.dates.map((d,i)=>[d,btPositive(r.capital*m.equity[i+1])]);
  const benchData=r.dates.map((d,i)=>[d,btPositive(r.capital*bm.equity[i+1])]);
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
  for(let i=ppy;i<=r.rets.length;i++){
    const win=r.rets.slice(i-ppy,i);
    const mean=win.reduce((a,b)=>a+b,0)/ppy;
    const sd=Math.sqrt(win.reduce((a,b)=>a+(b-mean)**2,0)/(ppy-1));
    rollSharpe.push([r.dates[i-1],+(sd?mean/sd*Math.sqrt(ppy):0).toFixed(2)]);
    rollVol.push([r.dates[i-1],+(sd*Math.sqrt(ppy)*100).toFixed(1)]);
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
    try{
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
    }catch(e){ $("#btSweepStatus").textContent="掃描失敗："+e.message; }
    finally{ sweepBtn.disabled=false; }
  };
}
