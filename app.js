(async function startDashboard(){
'use strict';
const el = id => document.getElementById(id);
const fmt = (n, digits=2) => Number.isFinite(n) ? n.toLocaleString('en-US',{maximumFractionDigits:digits,minimumFractionDigits:digits}) : '—';
const pct = n => Number.isFinite(n) ? (n>0?'+':'')+fmt(n)+'%' : '—';
const saved = await window.DASH_READY;
const series = Object.fromEntries(Object.entries(saved.series).map(([interval, coins])=>[interval,
  Object.fromEntries(Object.entries(coins).map(([name, pack])=>[name,pack.bars.map((r,i)=>({
  time:r[0]/1000,open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5],buy:+r[9],quote:+r[7],ret:pack.returns[i]
}))]))]));
const bars = series['1d'];
const names = Object.keys(bars);
const average = a => a.reduce((s,n)=>s+n,0)/a.length;
const sma = (data,n) => data.map((b,i)=>i+1<n ? {time:b.time} : {time:b.time,value:average(data.slice(i+1-n,i+1).map(x=>x.close))});
function calculate(data, periods=365) {
  const now = data.at(-1), change = 100*(now.ret??NaN);
  let peak = 0, maxDrawdown=0;
  for(const bar of data){peak=Math.max(peak,bar.close);maxDrawdown=Math.min(maxDrawdown,(bar.close/peak-1)*100);}
  let gain=0,loss=0,rsi=NaN;
  for(let i=1;i<data.length;i++){
    const delta=data[i].close-data[i-1].close;
    if(i<=14){gain+=Math.max(delta,0)/14;loss+=Math.max(-delta,0)/14;}
    else {gain=(gain*13+Math.max(delta,0))/14;loss=(loss*13+Math.max(-delta,0))/14;}
    if(i>=14)rsi=loss===0 ? (gain===0?50:100) : 100-100/(1+gain/loss);
  }
  const ret=data.slice(-31).slice(1).map((b,i)=>Math.log1p(b.ret));
  const mean=average(ret);
  const vol=ret.length===30 ? 100*Math.sqrt(periods*ret.reduce((s,x)=>s+(x-mean)**2,0)/29) : NaN;
  return {now,change,rsi,vol,maxDrawdown,total:100*(now.close/data[0].close-1),buy:100*now.buy/now.volume};
}
const chart=LightweightCharts.createChart(el('chart'),{
  autoSize:true,layout:{background:{color:'#090909'},textColor:'#a8b9cc'},
  grid:{vertLines:{color:'#242424'},horzLines:{color:'#242424'}},
  timeScale:{borderColor:'#344761',timeVisible:true},rightPriceScale:{borderColor:'#344761'}
});
const candles=chart.addSeries(LightweightCharts.CandlestickSeries,{
  upColor:'#54d9aa',downColor:'#fa7887',borderVisible:false,wickUpColor:'#54d9aa',wickDownColor:'#fa7887'
});
const ma20=chart.addSeries(LightweightCharts.LineSeries,{color:'#f4be77',lineWidth:1,priceLineVisible:false});
const ma60=chart.addSeries(LightweightCharts.LineSeries,{color:'#9aa8ff',lineWidth:1,priceLineVisible:false});
const volume=chart.addSeries(LightweightCharts.HistogramSeries,{priceScaleId:'',priceFormat:{type:'volume'},priceLineVisible:false});
volume.priceScale().applyOptions({scaleMargins:{top:.81,bottom:0}});
const card=(label,value)=>'<div class="card"><small>'+label+'</small><b>'+value+'</b></div>';
const row=(label,value)=>'<div class="data-row"><span>'+label+'</span><strong>'+value+'</strong></div>';
const signed=n=>'<span class="'+(n>=0?'pos':'neg')+'">'+pct(n)+'</span>';
const meters=n=>'<div class="meter"><i style="width:'+Math.max(0,Math.min(100,n))+'%"></i></div>';
const date=b=>new Date(b.time*1000).toISOString().slice(0,10);
const asOf = new Date(saved.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'});
el('status').textContent='歷史快照 · '+asOf+'（台灣時間）';
names.forEach(name=>el('symbol').add(new Option(name+' / USDT',name)));
const overview=names.map(name=>({name,...calculate(bars[name])}));
const positive=overview.filter(x=>x.change>0).length;
el('cards').innerHTML=overview.slice(0,4).map(x=>card(x.name+' / USDT · '+date(x.now),fmt(x.now.close,4)+' '+signed(x.change))).join('');
el('breadth').innerHTML=row('上漲幣種',positive+' / '+names.length)+meters(positive/names.length*100)+row('樣本漲跌中位數',signed((()=>{const a=overview.map(x=>x.change).sort((a,b)=>a-b);return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;})()));
overview.sort((a,b)=>b.change-a.change).forEach(x=>{
  const button=document.createElement('button');button.className='tile';button.type='button';
  button.innerHTML=x.name+'<b>'+pct(x.change)+'</b>';
  button.style.background=x.change>=0?'rgba(32,190,137,'+Math.min(.60,.12+Math.abs(x.change)/20)+')':'rgba(235,84,105,'+Math.min(.60,.12+Math.abs(x.change)/20)+')';
  button.onclick=()=>{el('symbol').value=x.name;choose();el('market').scrollIntoView({block:'nearest'});};
  el('tiles').append(button);
});
let selected, maShort, maLong, timer;
function render(rescale=false) {
  const count=Number(el('seek').value)+1, data=selected.slice(0,count), period=el('interval').value, factor={'1d':1,'4h':6,'1h':24,'15m':96}[period], d=calculate(data,365*factor);
  candles.setData(data);
  volume.setData(data.map(b=>({time:b.time,value:b.volume,color:b.close>=b.open?'#327d68':'#804655'})));
  ma20.setData(maShort.slice(0,count));ma60.setData(maLong.slice(0,count));
  for(const line of [ma20,ma60])line.applyOptions({visible:el('ma').checked});
  if(rescale)chart.timeScale().fitContent();
  el('date').textContent=new Date(d.now.time*1000).toISOString().slice(0,period==='1d'?10:16).replace('T',' ')+' UTC';
  el('caption').textContent=el('symbol').value+' / USDT · '+fmt(d.now.close,4);
  el('indicators').innerHTML=card('RSI 14',fmt(d.rsi,1))+card('30 根 K 線年化波動率',Number.isFinite(d.vol)?fmt(d.vol,1)+'%':'—')+card('起點至當日報酬',signed(d.total))+card('區間最大收盤回撤',pct(d.maxDrawdown));
  el('flows').innerHTML=row('當根成交額',fmt(d.now.quote,0)+' USDT')+row('主動買入／賣出',fmt(d.buy,1)+'%／'+fmt(100-d.buy,1)+'%')+meters(d.buy)+row('主動買賣量差',fmt(2*d.now.buy-d.now.volume,2)+' '+el('symbol').value);
  el('performance').innerHTML = [7,30,90].map(days=>card(days+' 日報酬',signed(data.length>days*factor?100*(data.slice(-days*factor).reduce((acc,b)=>acc*(1+b.ret),1)-1):NaN))).join('')+card('RSI 狀態',Number.isFinite(d.rsi)?(d.rsi>=70?'高於 70':d.rsi<=30?'低於 30':'30–70'):'—');
  const tail=data.slice(-20), averageVolume=average(tail.map(b=>b.volume));
  const high=Math.max(...tail.map(b=>b.high)),low=Math.min(...tail.map(b=>b.low));
  const baseReturn=data.slice(1).reduce((acc,b)=>acc*(1+b.ret),1)-1;
  el('risk').innerHTML=card('20 根最高價',fmt(high,4))+card('20 根最低價',fmt(low,4))+card('成交量／20 根均量',fmt(d.now.volume/averageVolume,2)+' 倍')+card('累積報酬',signed(baseReturn*100));
  el('source').textContent='來源 Binance Spot Klines · '+date(data[0])+' 至 '+date(d.now)+' · '+count+' 根已收盤日 K';
}
function stop(){clearInterval(timer);timer=null;el('replay').textContent='▶ 回放';}
function choose(){
  stop();selected=series[el('interval').value][el('symbol').value];maShort=sma(selected,20);maLong=sma(selected,60);
  el('seek').min=0;el('seek').max=selected.length-1;el('seek').value=selected.length-1;render(true);
}
el('symbol').onchange=choose;el('interval').onchange=choose;el('ma').onchange=()=>render();
el('seek').oninput=()=>{stop();render(true);};
el('replay').onclick=()=>{
  if(timer){stop();return;}
  if(el('seek').value===el('seek').max){el('seek').value=0;render(true);}
  el('replay').textContent='Ⅱ 暫停';
  timer=setInterval(()=>{if(el('seek').value===el('seek').max){stop();return;}el('seek').stepUp();render(true);},Number(el('speed').value));
};
const horizon = (data,n) => data.length>n ? 100*(data.slice(-n).reduce((product,bar)=>product*(1+bar.ret),1)-1) : NaN;
el('compare').innerHTML='<div class="compare-row"><strong>幣種</strong><strong>1 日</strong><strong>7 日</strong><strong>30 日</strong><strong>90 日</strong><strong>30 根年化波動率</strong></div>'+
  names.map(name=>'<div class="compare-row"><strong>'+name+'</strong>'+[1,7,30,90].map(n=>signed(horizon(bars[name],n))).join('')+'<span>'+fmt(calculate(bars[name]).vol,1)+'%</span></div>').join('');
const riskSymbol=el('riskSymbol'), riskFrom=el('riskFrom'), riskTo=el('riskTo');
names.forEach(name=>riskSymbol.add(new Option(name+' / USDT',name)));
function riskDateLimits(reset) {
  const daily=bars[riskSymbol.value], latest=date(daily.at(-1)), earliest=date(daily[0]);
  for(const field of [riskFrom,riskTo]){field.min=earliest;field.max=latest;}
  if(reset || riskFrom.value<earliest || riskFrom.value>latest)riskFrom.value=date(daily.at(-91) || daily[0]);
  if(reset || riskTo.value>latest || riskTo.value<earliest)riskTo.value=latest;
}
function createRiskLine(id,color) {
  const chart=LightweightCharts.createChart(el(id),{
    autoSize:true,layout:{background:{color:'#101010'},textColor:'#a3a9a7'},
    grid:{vertLines:{color:'#252525'},horzLines:{color:'#252525'}}
  });
  return {chart,line:chart.addSeries(LightweightCharts.AreaSeries,{
    lineColor:color,topColor:color+'55',bottomColor:color+'08',priceFormat:{type:'custom',formatter:v=>fmt(v,1)+'%'}
  })};
}
const returnLine=createRiskLine('holdingEquity','#58e3ac');
const drawdownLine=createRiskLine('holdingDrawdown','#ff818b');
function showHoldingRisk() {
  const panel=el('riskResults'), status=el('riskStatus');
  try {
    if(!el('riskForm').checkValidity())throw Error('請輸入有效日期、本金與無風險利率。');
    if(riskFrom.value>=riskTo.value)throw Error('結束日須晚於起始日。');
    const selected=bars[riskSymbol.value].filter(b=>date(b)>=riskFrom.value && date(b)<=riskTo.value);
    if(!selected.length || date(selected[0])!==riskFrom.value || date(selected.at(-1))!==riskTo.value)
      throw Error('起訖日須為資料內已有的日線日期。');
    const result=window.holdingRisk(selected,Number(el('riskCapital').value),Number(el('riskFree').value)/100);
    panel.innerHTML=card('累積報酬',signed(100*result.total))+card('期末價值',fmt(result.value)+' USDT')+
      card('損益',fmt(result.pnl)+' USDT')+card('年化複合報酬',pct(100*result.cagr))+
      card('年化波動率',pct(100*result.volatility))+card('最大回撤',pct(100*result.maxDrawdown))+
      card('年化夏普比率',fmt(result.sharpe))+card('歷史日 VaR 95%',pct(100*result.historicalVar))+
      card('最差單日報酬',pct(100*result.worst));
    status.textContent=riskSymbol.value+'/USDT · '+riskFrom.value+' 至 '+riskTo.value+' · '+result.days+' 筆日報酬';
    returnLine.line.setData(result.curve.map(p=>({time:p.time,value:p.value})));
    drawdownLine.line.setData(result.curve.map(p=>({time:p.time,value:p.drawdown})));
    returnLine.chart.timeScale().fitContent();drawdownLine.chart.timeScale().fitContent();
  } catch(error) {
    status.textContent=error.message;panel.replaceChildren();returnLine.line.setData([]);drawdownLine.line.setData([]);
  }
}
el('riskForm').onsubmit=event=>{event.preventDefault();showHoldingRisk();};
riskSymbol.onchange=()=>{riskDateLimits(false);showHoldingRisk();};
riskDateLimits(true);showHoldingRisk();
choose();
async function get(url) {
  const endpoint=url.startsWith('/api/')?'https://qtemp-backtest.onrender.com'+url:url;
  const response=await fetch(endpoint,{signal:AbortSignal.timeout(22000)});
  if(!response.ok)throw Error('HTTP '+response.status);
  return response.json();
}
async function external(){
  try {
    const d=(await get('https://api.alternative.me/fng/?limit=1')).data[0], score=Number(d.value);
    const labels={'Extreme Fear':'極度恐懼','Fear':'恐懼','Neutral':'中立','Greed':'貪婪','Extreme Greed':'極度貪婪'};
    if(!Number.isFinite(score)||score<0||score>100)throw Error();
    el('fear').innerHTML=row('恐懼與貪婪指數',score+' / 100 · '+(labels[d.value_classification]||'未分類'))+meters(score);
    const source=document.createElement('small');source.textContent='Alternative.me · '+new Date(Number(d.timestamp)*1000).toISOString().slice(0,10);el('fear').append(source);
  }catch{el('fear').textContent='Alternative.me 恐懼與貪婪指數目前無法讀取。';}
}
function compactUSD(value) {
  return Number.isFinite(value) ? new Intl.NumberFormat('zh-TW',{notation:'compact',maximumFractionDigits:2,style:'currency',currency:'USD'}).format(value) : '—';
}
async function marketOverview() {
  try {
    const response=await get('/api/market/crypto/resources/global');
    const q=response.data.quote.USD, d=response.data;
    if(response.source!=='CoinMarketCap')throw Error();
    el('global').innerHTML=card('全球加密市值 · CMC',compactUSD(q.total_market_cap))+
      card('24 小時成交量 · CMC',compactUSD(q.total_volume_24h))+
      card('BTC 市占率',fmt(d.btc_dominance,1)+'%')+card('ETH 市占率',fmt(d.eth_dominance,1)+'%');
    el('global').title='更新時間 '+(d.last_updated || response.checkedAt || '未知');
  } catch {
    el('global').textContent='CoinMarketCap 全球市場資料暫時無法取得。';
  }
}
async function rankings() {
  const panel=el('cmc');
  try {
    const data=await get('/api/market/crypto/assets?provider=CoinMarketCap');
    if(data.source!=='CoinMarketCap'||!data.items?.length)throw Error();
    const draw=()=>{
      const q=el('rankQuery').value.trim().toLowerCase();
      const matches=data.items.filter(item=>[item.name,item.symbol].some(x=>String(x||'').toLowerCase().includes(q)));
      panel.replaceChildren();
      const stamp=document.createElement('small');
      stamp.textContent='CoinMarketCap · '+(data.checkedAt||'')+' · 前 '+data.items.length+' 名';
      panel.append(stamp);
      for(const item of matches.slice(0,15)){
        const tr=document.createElement('div');tr.className='rank-row';
        const cells=[item.rank??data.items.indexOf(item)+1,item.symbol,compactUSD(item.marketCap),'$'+fmt(item.price,item.price<1?4:2)];
        for(const value of cells){const span=document.createElement('span');span.textContent=value;tr.append(span);}
        panel.append(tr);
      }
      if(!matches.length)panel.append('沒有符合的幣種');
    };
    el('rankQuery').oninput=draw;draw();
  } catch {panel.textContent='CMC 排行暫時無法取得。';}
}
const converter=window.OpenCC?.Converter({from:'cn',to:'twp'});
let newsItems=[],newsLabel='',refreshing=false;
function renderNews() {
  const panel=el('feed'), filter=el('newsFilter').value;
  const stories=newsItems.filter(story=>!filter||story.coins.includes(filter));
  el('timeline').replaceChildren();
  panel.replaceChildren();
  const stamp=document.createElement('small');stamp.textContent=newsLabel+' · '+stories.length+' 則';panel.append(stamp);
  const counts=new Map();
  for(const story of stories){
    const day=new Date(story.time).toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
    counts.set(day,(counts.get(day)||0)+1);
  }
  for(const [day,count] of [...counts].slice(0,7).reverse()){
    const bar=document.createElement('span');bar.textContent=day.slice(5)+' · '+count;
    bar.style.setProperty('--scale',String(count/Math.max(...counts.values())));
    el('timeline').append(bar);
  }
  for(const story of stories.slice(0,20)){
    const article=document.createElement('article');article.className='story';
    const meta=document.createElement('small');
    const time=new Date(story.time).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
    meta.textContent=story.coins.join(' / ')+'　·　'+time+'　·　'+(story.source||'Equation News');
    const link=document.createElement('a');link.textContent=converter?converter(story.title):story.title;
    try {const url=new URL(story.eventUrl||story.url);if(url.protocol==='https:'){link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';}}catch{}
    article.append(meta,link);
    if(story.summary?.length){
      const detail=document.createElement('details'), summary=document.createElement('summary');
      summary.textContent='新聞摘要';detail.append(summary);
      const list=document.createElement('ul');
      for(const point of story.summary.slice(0,4)){if(typeof point!=='string')continue;const line=document.createElement('li');line.textContent=converter?converter(point):point;list.append(line);}
      detail.append(list);article.append(detail);
    }
    panel.append(article);
  }
}
function combineNews(feeds) {
  const map=new Map();
  for(const [coin,stories] of feeds){
    for(const story of stories){
      if(!story.title||!Number.isFinite(Date.parse(story.time)))continue;
      const key=story.eventUrl||story.url||story.title;
      const previous=map.get(key);
      if(previous){if(!previous.coins.includes(coin))previous.coins.push(coin);}
      else map.set(key,{...story,coins:[coin]});
    }
  }
  return [...map.values()].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
}
async function refreshNews() {
  if(refreshing)return;
  refreshing=true;el('newsReload').disabled=true;
  const saved=window.EQUATION_NEWS;
  if(!newsItems.length&&saved){newsItems=combineNews(Object.entries(saved.feeds));newsLabel='Equation News 快照 · '+new Date(saved.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})+'（台灣時間）';renderNews();}
  try {
    const coins=['BTC','ETH'];
    const results=await Promise.allSettled(coins.map(coin=>get('/api/market/crypto/events/'+coin)));
    const feeds=results.flatMap((result,index)=>result.status==='fulfilled'&&Array.isArray(result.value.events)?[[coins[index],result.value.events]]:[]);
    const live=combineNews(feeds);
    if(live.length){
      newsItems=live;
      newsLabel='Equation News · '+(feeds.length===coins.length?'已更新':feeds.map(f=>f[0]).join('、')+' 已更新，部分來源暫不可用');
      renderNews();
    } else if(!newsItems.length)el('feed').textContent='方程式新聞暫時無法取得，可點重新整理重試。';
    else if(!newsLabel.includes('快照')){newsLabel='Equation News · 更新失敗，顯示上次取得的新聞';renderNews();}
  } finally {refreshing=false;el('newsReload').disabled=false;}
}
el('newsFilter').onchange=renderNews;
el('newsReload').onclick=refreshNews;
external();marketOverview();rankings();refreshNews();

async function depth() {
  const coin=el('symbol').value, panel=el('depth');
  const draw=(book,label)=>{
    const bid=Number(book.bids[0][0]),ask=Number(book.asks[0][0]);
    panel.innerHTML='<small>'+coin+'/USDT · '+label+' · 買賣價差 '+fmt(ask-bid,6)+' USDT</small>'+
      '<div class="depth-grid"><div><strong class="pos">委買</strong>'+book.bids.map(([price,size])=>row(fmt(Number(price),6),fmt(Number(size),3))).join('')+
      '</div><div><strong class="neg">委賣</strong>'+book.asks.map(([price,size])=>row(fmt(Number(price),6),fmt(Number(size),3))).join('')+'</div></div>';
  };
  if(coin==='BTC'&&window.BTC_DEPTH)draw(window.BTC_DEPTH,'快照 '+new Date(window.BTC_DEPTH.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}));
  else panel.textContent='讀取 Binance 委託簿…';
  try{
    const book=await get('https://data-api.binance.vision/api/v3/depth?symbol='+coin+'USDT&limit=5');
    if(el('symbol').value===coin)draw(book,'取得時間 '+new Date().toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei'}));
  }catch{if(el('symbol').value===coin&&(coin!=='BTC'||!window.BTC_DEPTH))panel.textContent='Binance 委託簿目前無法讀取。';}
}
el('symbol').addEventListener('change',depth);
el('tiles').addEventListener('click',depth);
el('depthReload').onclick=depth;
depth();

})().catch(error=>{document.getElementById('status').textContent='歷史資料載入失敗，請重新整理。'; console.error(error);});
