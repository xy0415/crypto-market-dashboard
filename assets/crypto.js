/* Crypto page: browser-live data (Binance / OKX / CoinGecko / DefiLlama / Deribit / mempool) */
"use strict";
const CRYPTO_TOP=["BTC","ETH","SOL","BNB","XRP","DOGE","ADA","AVAX","LINK","SUI","LTC","TRX","DOT","NEAR","UNI","AAVE","PEPE","SHIB","TON","XLM","HBAR","ICP","APT","ARB","OP","INJ","FIL","ATOM","ETC","BCH","TAO","ONDO","RENDER","FET","SEI","TIA","WIF","BONK","ENA","HYPE"];
let cryptoState={sym:"BTCUSDT",interval:"1d"};
// Numeric API fields must never be interpolated as unchecked HTML.
function publicNumericText(value){
  if(typeof value!=="number"&&(typeof value!=="string"||!value.trim()))return "—";
  const n=Number(value);
  return Number.isFinite(n)&&n>=0?String(n):"—";
}
// An invalid or delisted requested symbol can make Binance reject the entire batch.
// Retry with the public all-symbol ticker only on a rejected batch (HTTP 400).
async function fetchCryptoTickers(syms){
  const base="https://data-api.binance.vision/api/v3/ticker/24hr";
  let rows;
  try{
    rows=await FD.fetchJSON(base+"?symbols="+encodeURIComponent(JSON.stringify(syms)),{ttl:20000});
  }catch(e){
    if(!/HTTP 400$/.test(e.message))throw e;
    rows=await FD.fetchJSON(base,{ttl:20000});
  }
  if(!Array.isArray(rows))throw Error("行情格式錯誤");
  const wanted=new Set(syms);
  const matched=rows.filter(t=>wanted.has(t.symbol)&&Number.isFinite(+t.lastPrice)&&+t.lastPrice>0&&Number.isFinite(+t.closeTime)&&+t.closeTime>0);
  if(!matched.length)throw Error("主流幣行情缺失");
  return matched;
}


FD.pages.crypto = {
  title:"加密貨幣", sub:"現貨查詢快照 · 合約資金費率 · DeFi · 穩定幣 · 鏈上",
  async render(el){
    const version=FD.routeVersion;
    el.innerHTML=`
    <div class="grid g4" id="cryptoKpi"><div class="loading">連線 Binance…</div></div>
    <div class="grid g3" style="margin-top:14px">
      <div class="card span2"><h3>K 線圖 <span class="badge snap">查詢快照</span></h3>
        <div class="controls">
          <label>幣種 <select id="cSym">${CRYPTO_TOP.map(s=>`<option value="${s}USDT" ${s==="BTC"?"selected":""}>${s}/USDT</option>`).join("")}</select></label>
          <label>週期 <select id="cInt">
            <option value="15m">15分鐘</option><option value="1h">1小時</option>
            <option value="4h">4小時</option><option value="1d" selected>日線</option>
            <option value="1w">週線</option></select></label>
          <span id="cLivePrice" class="num" style="font-size:17px;font-weight:700"></span>
        </div>
        <div id="cChart" class="chart lg"></div>
        <div id="cChartSrc"></div></div>
      <div class="card"><h3>現貨五檔委託簿</h3><p class="sub" id="depthSym">${cryptoState.sym.replace("USDT","/USDT")} · Binance</p>
        <div id="depthBox" class="loading">載入中…</div></div>
    </div>
    <div class="card" style="margin-top:14px"><h3>主流幣熱力圖（24h）</h3>
      <div id="cHeat" class="loading">載入中…</div>
      <div id="cHeatSrc"></div></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>市值排行 Top 30</h3><p class="sub">CoinGecko · 含市值與 24h 漲跌</p>
        <div id="cgTable" class="loading">載入 CoinGecko…</div></div>
      <div class="card"><h3>類別市值 Treemap</h3><p class="sub">CoinGecko 類別（面積=市值，顏色=24h 漲跌）</p>
        <div id="cgCat" class="chart"></div><div id="cgCatSrc"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>永續合約資金費率排行</h3><p class="sub">Hyperliquid 全市場（正=多方付費，負=空方付費）</p>
        <div id="fundBox" class="loading">載入中…</div></div>
      <div class="card"><h3>未平倉量排行（OI）</h3><p class="sub">Hyperliquid 永續合約</p>
        <div id="oiBox" class="loading">載入中…</div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>BTC / ETH 合約指標</h3><p class="sub">Binance 合約 + Deribit 隱含波動率</p>
        <div id="derivBox" class="loading">載入中…</div></div>
      <div class="card"><h3>BTC 鏈上狀態</h3><p class="sub">mempool.space 即時</p>
        <div id="chainBox" class="loading">載入中…</div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>DeFi 各鏈 TVL</h3><p class="sub">DefiLlama</p>
        <div id="tvlChart" class="chart sm"></div><div id="tvlSrc"></div></div>
      <div class="card"><h3>穩定幣流通量</h3><p class="sub">DefiLlama Stablecoins</p>
        <div id="stableBox" class="loading">載入中…</div></div>
    </div>
    <div class="card" style="margin-top:14px"><h3>全部主流幣行情（Binance 現貨）</h3>
      <div id="cTable" class="loading">載入中…</div></div>`;
    $("#cSym").value=cryptoState.sym;
    $("#cInt").value=cryptoState.interval;
    const fmt=FD.fmt, cls=FD.cls;
    /* --- tickers --- */
    let tickers=[];
    try{
      const syms=CRYPTO_TOP.map(s=>s+"USDT");
      tickers=await fetchCryptoTickers(syms);
      tickers.sort((a,b)=>+b.quoteVolume-+a.quoteVolume);
      const bySym=Object.fromEntries(tickers.map(t=>[t.symbol,t]));
      const missing=syms.filter(s=>!bySym[s]);
      let globalHtml="";
      try{
        const g=await FD.fetchJSON("https://api.coingecko.com/api/v3/global",{ttl:300000});
        const d=g.data;
        globalHtml=`<div class="card kpi" style="--kc:#6e6e73"><div class="label"><span>加密總市值</span></div>
          <div class="value">${fmt.money(d.total_market_cap.usd)}</div>
          <div class="delta ${cls(d.market_cap_change_percentage_24h_usd)}">${fmt.pct(d.market_cap_change_percentage_24h_usd)} (24h)</div></div>
          <div class="card kpi" style="--kc:#3a3a3c"><div class="label"><span>BTC 市占率</span></div>
          <div class="value">${d.market_cap_percentage.btc.toFixed(1)}%</div>
          <div class="delta" style="color:var(--muted)">ETH ${d.market_cap_percentage.eth.toFixed(1)}%</div></div>`;
      }catch(e){}
      if(version!==FD.routeVersion)return;
      $("#cryptoKpi").innerHTML=["BTCUSDT","ETHUSDT"].map(s=>{const t=bySym[s];if(!t)return"";
        return `<div class="card kpi" style="--kc:#6e6e73"><div class="label"><span>${s.replace("USDT","/USDT")}</span><span class="badge snap">查詢快照</span></div>
        <div class="value" id="kpi-${s}">${fmt.num(+t.lastPrice)}</div>
        <div class="delta ${cls(+t.priceChangePercent)}">${fmt.pct(+t.priceChangePercent)} (24h) · 成交 ${fmt.money(+t.quoteVolume)}</div><small class="sub">報價時間 ${fmt.date(t.closeTime)}</small></div>`;}).join("")+globalHtml;
      $("#cHeat").innerHTML=`<div class="tiles">${tickers.map(t=>{
        const p=+t.priceChangePercent,a=Math.min(Math.abs(p)/8,1);
        const intl=document.body.classList.contains("intl");
        const rgb=(p>0)!==intl? "246,70,93":"14,203,129";
        return `<div class="tile" style="background:rgba(${rgb},${0.10+a*0.38})" data-sym="${t.symbol}">
          <b>${t.symbol.replace("USDT","")}</b><small>${fmt.num(+t.lastPrice)} USDT</small>
          <span class="pct">${fmt.pct(p)}</span></div>`;}).join("")}</div>`;
      $$("#cHeat .tile").forEach(tile=>tile.onclick=()=>{
        cryptoState.sym=tile.dataset.sym; $("#cSym").value=cryptoState.sym;
        drawCryptoChart(); drawDepth();
        $("#cChart").scrollIntoView({behavior:"smooth",block:"center"});
      });
      $("#cHeatSrc").innerHTML=FD.srcLine("Binance 現貨 24h ticker · 最新成交 "+fmt.date(Math.max(...tickers.map(t=>+t.closeTime)))+(missing.length?" · 未取得 "+missing.map(s=>s.replace("USDT","")).join("、"):""),"snap","查詢快照");
      $("#cTable").innerHTML=`<div class="tblWrap"><table class="sortable"><thead><tr>
        <th>幣種</th><th>價格 (USDT)</th><th>24h%</th><th>24h 高</th><th>24h 低</th><th>24h 成交額</th></tr></thead>
        <tbody>${tickers.map(t=>`<tr class="rowLink" data-sym="${t.symbol}">
          <td class="name"><b>${t.symbol.replace("USDT","")}</b></td><td>${fmt.num(+t.lastPrice)}</td>
          <td>${FD.pill(+t.priceChangePercent)}</td><td>${fmt.num(+t.highPrice)}</td>
          <td>${fmt.num(+t.lowPrice)}</td><td>${fmt.money(+t.quoteVolume)}</td></tr>`).join("")}</tbody></table></div>`
        +FD.srcLine("Binance 現貨 · 24h 快照 · 點擊任一列切換 K 線","snap","查詢快照");
      $$("#cTable tr[data-sym]").forEach(tr=>tr.onclick=()=>{
        cryptoState.sym=tr.dataset.sym; $("#cSym").value=cryptoState.sym;
        drawCryptoChart(); drawDepth();
        $("#cChart").scrollIntoView({behavior:"smooth",block:"center"});
      });
      FD.makeSortable(el);
    }catch(e){
      if(version!==FD.routeVersion)return;
      $("#cHeat").classList.remove("loading");
      $("#cTable").classList.remove("loading");
      $("#cHeat").textContent="行情載入失敗，請稍後重新整理";
      $("#cTable").textContent="行情載入失敗，請稍後重新整理";
      $("#cryptoKpi").innerHTML=`<div class="err">Binance 連線失敗：${esc(e.message)}</div>`;
    }
    if(version!==FD.routeVersion)return;
    /* --- chart + depth --- */
    $("#cSym").onchange=e=>{cryptoState.sym=e.target.value;drawCryptoChart();drawDepth();};
    $("#cInt").onchange=e=>{cryptoState.interval=e.target.value;drawCryptoChart();};
    drawCryptoChart(); drawDepth();
    const timer=setInterval(()=>{ if($("#depthBox")) drawDepth(true); },20000);
    FD.timers.push(timer);
    /* --- CoinGecko --- */
    try{
      const mk=await FD.fetchJSON("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=30&page=1&price_change_percentage=24h,7d",{ttl:300000});
      if(version!==FD.routeVersion)return;
      $("#cgTable").innerHTML=`<div class="tblWrap"><table class="sortable"><thead><tr>
        <th>#</th><th>幣種</th><th>價格</th><th>24h%</th><th>7d%</th><th>市值</th></tr></thead>
        <tbody>${mk.map(c=>`<tr><td>${publicNumericText(c.market_cap_rank)}</td>
          <td class="name"><b>${esc(c.symbol.toUpperCase())}</b> <small style="color:var(--faint)">${esc(c.name)}</small></td>
          <td>${fmt.num(c.current_price)}</td><td>${FD.pill(c.price_change_percentage_24h)}</td>
          <td>${FD.pill(c.price_change_percentage_7d_in_currency)}</td>
          <td>${fmt.money(c.market_cap)}</td></tr>`).join("")}</tbody></table></div>`
        +FD.srcLine("CoinGecko markets · 快取 5 分鐘","snap","查詢快照");
      FD.makeSortable(el);
    }catch(e){ if(version!==FD.routeVersion)return; $("#cgTable").innerHTML=`<div class="err">CoinGecko 載入失敗（免費額度限制，稍後重試）：${esc(e.message)}</div>`; }
    try{
      const cats=await FD.fetchJSON("https://api.coingecko.com/api/v3/coins/categories",{ttl:600000});
      if(version!==FD.routeVersion)return;
      const intl=document.body.classList.contains("intl");
      const upRgb=intl? "14,203,129":"246,70,93", dnRgb=intl? "246,70,93":"14,203,129";
      const data=cats.filter(c=>c.market_cap>0).sort((a,b)=>b.market_cap-a.market_cap).slice(0,24)
        .map(c=>({name:c.name,value:c.market_cap,
          itemStyle:{color:`rgba(${(c.market_cap_change_24h??0)>=0?upRgb:dnRgb},.55)`},
          chg:c.market_cap_change_24h}));
      FD.echart($("#cgCat"),{tooltip:{formatter:p=>`${esc(p.name)}<br>市值 ${fmt.money(p.value)}<br>24h ${fmt.pct(p.data.chg)}`},
        series:[{type:"treemap",data,roam:false,nodeClick:false,breadcrumb:{show:false},
          label:{color:"#fff",fontSize:11,formatter:p=>p.name},
          itemStyle:{borderColor:"#f6f6f6",borderWidth:2,gapWidth:2}}]});
      $("#cgCatSrc").innerHTML=FD.srcLine("CoinGecko categories","snap","查詢快照");
    }catch(e){ if(version!==FD.routeVersion)return; $("#cgCat").innerHTML=`<div class="err">類別資料載入失敗：${esc(e.message)}</div>`; }
    /* --- Hyperliquid funding / OI --- */
    try{
      const [meta,ctxs]=await FD.fetchJSON("https://api.hyperliquid.xyz/info",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({type:"metaAndAssetCtxs"}),ttl:60000});
      if(version!==FD.routeVersion)return;
      const rows=meta.universe.map((u,i)=>({coin:u.name,...ctxs[i],isDelisted:u.isDelisted===true}))
        .filter(r=>!r.isDelisted && +r.openInterest>0)
        .map(r=>({coin:r.coin,funding:+r.funding*100,oi:+r.openInterest*+r.markPx,
                  mark:+r.markPx,vol:+r.dayNtlVlm}));
      const fund=[...rows].sort((a,b)=>b.funding-a.funding);
      const fundRows=[...fund.slice(0,8),...fund.slice(-8).reverse()];
      $("#fundBox").innerHTML=`<div class="tblWrap"><table><thead><tr><th>幣種</th><th>資金費率(1h)</th><th>年化約</th><th>標記價格</th></tr></thead>
        <tbody>${fundRows.map(r=>`<tr><td class="name"><b>${esc(r.coin)}</b></td>
          <td class="${cls(-r.funding)}">${fmt.pct(r.funding,4)}</td>
          <td>${fmt.pct(r.funding*24*365,0)}</td><td>${fmt.num(r.mark)}</td></tr>`).join("")}</tbody></table></div>`
        +FD.srcLine("Hyperliquid metaAndAssetCtxs · 共 "+rows.length+" 個永續合約","snap","查詢快照");
      const oi=[...rows].sort((a,b)=>b.oi-a.oi).slice(0,14);
      $("#oiBox").innerHTML=`<div class="tblWrap"><table><thead><tr><th>幣種</th><th>未平倉量</th><th>24h 成交量</th><th>資金費率(1h)</th></tr></thead>
        <tbody>${oi.map(r=>`<tr><td class="name"><b>${esc(r.coin)}</b></td><td>${fmt.money(r.oi)}</td>
          <td>${fmt.money(r.vol)}</td><td>${fmt.pct(r.funding,4)}</td></tr>`).join("")}</tbody></table></div>`
        +FD.srcLine("Hyperliquid · OI 以標記價格換算 USD","snap","查詢快照");
    }catch(e){
      if(version!==FD.routeVersion)return;
      $("#fundBox").innerHTML=`<div class="err">Hyperliquid 載入失敗：${esc(e.message)}</div>`;
      $("#oiBox").innerHTML="";
    }
    /* --- derivatives snapshot --- */
    try{
      const [premB,oiB,premE,dvol]=await Promise.all([
        FD.fetchJSON("https://www.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT",{ttl:60000}),
        FD.fetchJSON("https://www.binance.com/fapi/v1/openInterest?symbol=BTCUSDT",{ttl:60000}),
        FD.fetchJSON("https://www.binance.com/fapi/v1/premiumIndex?symbol=ETHUSDT",{ttl:60000}),
        FD.fetchJSON("https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp="+(Date.now()-86400000)+"&end_timestamp="+Date.now()+"&resolution=3600",{ttl:300000}).catch(()=>null),
      ]);
      if(version!==FD.routeVersion)return;
      const dvolLast=dvol?.result?.data?.at(-1)?.[4];
      $("#derivBox").innerHTML=`<div class="statGrid">
        <div class="stat"><small>BTC 資金費率 (8h)</small><b>${fmt.pct(+premB.lastFundingRate*100,4)}</b></div>
        <div class="stat"><small>BTC 標記價格</small><b>${fmt.num(+premB.markPrice)}</b></div>
        <div class="stat"><small>BTC 未平倉 (Binance)</small><b>${fmt.num(+oiB.openInterest,0)} BTC</b></div>
        <div class="stat"><small>ETH 資金費率 (8h)</small><b>${fmt.pct(+premE.lastFundingRate*100,4)}</b></div>
        <div class="stat"><small>BTC DVOL 隱含波動</small><b>${Number.isFinite(dvolLast)?fmt.num(dvolLast,1)+"%":"—"}</b></div>
        <div class="stat"><small>下次資金結算</small><b>${fmt.date(+premB.nextFundingTime)}</b></div>
        </div>`+FD.srcLine("Binance 合約 (www.binance.com/fapi) + Deribit DVOL","snap","查詢快照");
    }catch(e){ if(version!==FD.routeVersion)return; $("#derivBox").innerHTML=`<div class="err">合約指標載入失敗：${esc(e.message)}</div>`; }
    /* --- onchain --- */
    try{
      const [fees,height,hash]=await Promise.all([
        FD.fetchJSON("https://mempool.space/api/v1/fees/recommended",{ttl:60000}),
        FD.fetchJSON("https://mempool.space/api/blocks/tip/height",{ttl:60000}),
        FD.fetchJSON("https://mempool.space/api/v1/mining/hashrate/1m",{ttl:600000}).catch(()=>null),
      ]);
      if(version!==FD.routeVersion)return;
      const hr=hash?.hashrates?.at(-1)?.avgHashrate;
      $("#chainBox").innerHTML=`<div class="statGrid">
        <div class="stat"><small>區塊高度</small><b>${(+height).toLocaleString()}</b></div>
        <div class="stat"><small>最快手續費</small><b>${publicNumericText(fees.fastestFee)} sat/vB</b></div>
        <div class="stat"><small>半小時手續費</small><b>${publicNumericText(fees.halfHourFee)} sat/vB</b></div>
        <div class="stat"><small>經濟手續費</small><b>${publicNumericText(fees.economyFee)} sat/vB</b></div>
        <div class="stat"><small>全網算力</small><b>${hr?(hr/1e18).toFixed(0)+" EH/s":"—"}</b></div>
        </div>`+FD.srcLine("mempool.space","snap","查詢快照");
    }catch(e){ if(version!==FD.routeVersion)return; $("#chainBox").innerHTML=`<div class="err">鏈上資料載入失敗：${esc(e.message)}</div>`; }
    /* --- DeFi --- */
    try{
      const chains=await FD.fetchJSON("https://api.llama.fi/v2/chains",{ttl:600000});
      if(version!==FD.routeVersion)return;
      const top=chains.sort((a,b)=>b.tvl-a.tvl).slice(0,12);
      FD.echart($("#tvlChart"),{tooltip:{formatter:p=>`${esc(p.name)}<br>TVL ${fmt.money(p.value)}`},
        xAxis:{type:"value",...FD.AXIS,axisLabel:{...FD.AXIS.axisLabel,formatter:v=>fmt.money(v)}},
        yAxis:{type:"category",inverse:true,data:top.map(c=>c.name),...FD.AXIS},
        grid:{left:8,right:20,top:10,bottom:10,containLabel:true},
        series:[{type:"bar",data:top.map(c=>c.tvl),
          itemStyle:{color:"#6e6e73",borderRadius:[0,6,6,0]},
          label:{show:true,position:"right",color:"#767a7e",formatter:p=>fmt.money(p.value)}}]});
      $("#tvlSrc").innerHTML=FD.srcLine("DefiLlama chains","snap","查詢快照");
    }catch(e){ if(version!==FD.routeVersion)return; $("#tvlChart").innerHTML=`<div class="err">TVL 載入失敗：${esc(e.message)}</div>`; }
    try{
      const st=await FD.fetchJSON("https://stablecoins.llama.fi/stablecoins?includePrices=true",{ttl:600000});
      if(version!==FD.routeVersion)return;
      const all=st.peggedAssets.map(a=>({name:a.name,symbol:a.symbol,
        mcap:a.circulating?.peggedUSD||0})).filter(r=>r.mcap>0)
        .sort((a,b)=>b.mcap-a.mcap);
      const rows=all.slice(0,10);
      const total=all.reduce((s,r)=>s+r.mcap,0);  /* denominator: all stablecoins */
      $("#stableBox").innerHTML=`<div class="tblWrap"><table><thead><tr><th>穩定幣</th><th>流通量</th><th>占比</th></tr></thead>
        <tbody>${rows.map(r=>`<tr><td class="name"><b>${esc(r.symbol)}</b> <small style="color:var(--faint)">${esc(r.name)}</small></td>
          <td>${fmt.money(r.mcap)}</td><td>${(r.mcap/total*100).toFixed(1)}%</td></tr>`).join("")}</tbody></table></div>`
        +FD.srcLine(`DefiLlama Stablecoins · 占比分母為全部 ${all.length} 種穩定幣總流通量 ${fmt.money(total)}`,"snap","查詢快照");
    }catch(e){ if(version!==FD.routeVersion)return; $("#stableBox").innerHTML=`<div class="err">穩定幣資料載入失敗：${esc(e.message)}</div>`; }
  }
};

async function drawCryptoChart(){
  const el=document.getElementById("cChart"); if(!el) return;
  const {sym,interval}=cryptoState;
  try{
    const limit=interval==="1d"?1000:500;
    const kl=await FD.fetchJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}`,{ttl:30000});
    if(!el.isConnected||cryptoState.sym!==sym||cryptoState.interval!==interval)return;
    if(!Array.isArray(kl)||!kl.length)throw Error("K線缺失");
    const dates=kl.map(k=>new Date(k[0]).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",
      month:"2-digit",day:"2-digit",...(interval.endsWith("m")||interval.endsWith("h")?{hour:"2-digit",minute:"2-digit",hour12:false}:{})}));
    const c=kl.map(k=>+k[4]);
    const up=getComputedStyle(document.body).getPropertyValue("--up").trim();
    const dn=getComputedStyle(document.body).getPropertyValue("--down").trim();
    FD.echart(el,{
      legend:{textStyle:{color:"#767a7e",fontSize:11},top:0,data:["K線","MA20","MA60"]},
      xAxis:{type:"category",data:dates,...FD.AXIS,axisLabel:{...FD.AXIS.axisLabel,hideOverlap:true}},
      yAxis:[{type:"value",scale:true,...FD.AXIS},{type:"value",scale:true,splitLine:{show:false},axisLabel:{show:false}}],
      dataZoom:[{type:"inside"},{type:"slider",height:18,bottom:0,borderColor:"#d8d9da",
        fillerColor:"rgba(247,147,26,.15)",textStyle:{color:"#767a7e"}}],
      grid:{left:8,right:14,top:36,bottom:46,containLabel:true},
      series:[
        {name:"成交量",type:"bar",yAxisIndex:1,
         data:kl.map((k,i)=>({value:+k[5],itemStyle:{color:(c[i]>=(c[i-1]??c[i])?up:dn)+"55"}}))},
        {name:"K線",type:"candlestick",data:kl.map(k=>[+k[1],+k[4],+k[3],+k[2]]),
         itemStyle:{color:up,color0:dn,borderColor:up,borderColor0:dn}},
        {name:"MA20",type:"line",data:FD.IND.sma(c,20),showSymbol:false,lineStyle:{width:1.4,color:"#3a3a3c"},itemStyle:{color:"#3a3a3c"}},
        {name:"MA60",type:"line",data:FD.IND.sma(c,60),showSymbol:false,lineStyle:{width:1.4,color:"#9a9aa0"},itemStyle:{color:"#9a9aa0"}},
      ]});
    $("#cLivePrice").textContent=sym.replace("USDT","/USDT")+" "+FD.fmt.num(c.at(-1));
    $("#cChartSrc").innerHTML=FD.srcLine(`Binance 現貨 ${interval} K 線 · 最後一根 ${new Date(kl.at(-1)[0]).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})}（台北） · ${kl.at(-1)[6]>=Date.now()?"最後一根尚未收盤":"最後一根已收盤"}`,"snap","查詢快照");
  }catch(e){ if(el.isConnected&&cryptoState.sym===sym&&cryptoState.interval===interval) el.innerHTML=`<div class="err">K 線載入失敗：${esc(e.message)}</div>`; }
}
async function drawDepth(silent=false){
  const box=document.getElementById("depthBox"); if(!box) return;
  const sym=cryptoState.sym;
  $("#depthSym").textContent=sym.replace("USDT","/USDT")+" · Binance · 每20秒更新";
  try{
    const d=await FD.fetchJSON(`https://data-api.binance.vision/api/v3/depth?symbol=${sym}&limit=5`,{ttl:0});
    if(!box.isConnected||cryptoState.sym!==sym)return;
    if(!Array.isArray(d.bids)||!d.bids.length||!Array.isArray(d.asks)||!d.asks.length)throw Error("委託簿缺失");
    const fmt=FD.fmt;
    const maxQ=Math.max(...d.bids.map(b=>+b[1]),...d.asks.map(a=>+a[1]));
    const intl=document.body.classList.contains("intl");
    const bidRgb=intl? "14,203,129":"246,70,93", askRgb=intl? "246,70,93":"14,203,129";
    const row=(p,q,side)=>`<div class="barRow" style="grid-template-columns:1fr 1fr">
      <span class="num ${side==="bid"?"up":"down"}">${esc(String(p).replace(/(\.\d*?[1-9])0+$|\.0+$/,"$1"))}</span>
      <span class="track"><span class="fill" style="right:0;width:${+q/maxQ*100}%;background:rgba(${side==="bid"?bidRgb:askRgb},.45)"></span>
      <span class="num" style="position:relative;float:right;padding-right:6px">${fmt.num(+q,4)}</span></span></div>`;
    box.innerHTML=`<small style="color:var(--faint)">賣出 Ask</small>
      ${[...d.asks].reverse().map(a=>row(a[0],a[1],"ask")).join("")}
      <div style="border-top:1px dashed var(--line2);margin:7px 0"></div>
      <small style="color:var(--faint)">買入 Bid</small>
      ${d.bids.map(b=>row(b[0],b[1],"bid")).join("")}
      ${FD.srcLine("Binance depth · 價差 "+(+d.asks[0][0]-+d.bids[0][0]).toFixed(Math.max(0,...[d.asks[0][0],d.bids[0][0]].map(p=>String(p).split(".")[1]?.length||0)))+" · 查詢 "+fmt.date(Date.now()),"live","20秒查詢")}`;
  }catch(e){ if(box.isConnected&&cryptoState.sym===sym) box.innerHTML=`<div class="err">委託簿更新失敗（舊值已隱藏）：${esc(e.message)}</div>`; }
}
