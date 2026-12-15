'use strict';
window.holdingRisk = function holdingRisk(bars, capital, annualRiskFree) {
  const start = bars[0], end = bars.at(-1);
  const days = (end.time-start.time)/86400;
  if (bars.length < 2 || !Number.isInteger(days) || days !== bars.length - 1 ||
      bars.slice(1).some((bar,i)=>bar.time-bars[i].time!==86400 || !Number.isFinite(bar.ret))) {
    throw new Error('此區間至少需要兩根連續且完整的日線。');
  }
  let value = capital, peak = capital, maxDrawdown = 0;
  const curve = [{time:start.time, value:0, drawdown:0}];
  const daily = [];
  for (const bar of bars.slice(1)) {
    daily.push(bar.ret);
    value *= 1 + bar.ret;
    peak = Math.max(peak,value);
    const drawdown = value/peak-1;
    maxDrawdown = Math.min(maxDrawdown,drawdown);
    curve.push({time:bar.time,value:100*(value/capital-1),drawdown:100*drawdown});
  }
  const mean = daily.reduce((a,b)=>a+b,0)/days;
  const deviation = days>1 ? Math.sqrt(daily.reduce((acc,r)=>acc+(r-mean)**2,0)/(days-1)) : NaN;
  const dailyRiskFree = Math.expm1(Math.log1p(annualRiskFree)/365);
  const sorted = daily.slice().sort((a,b)=>a-b);
  const tailSize = Math.ceil(.05*days);
  return {
    days, value, pnl:value-capital, total:value/capital-1,
    cagr:days>=365 ? Math.expm1(Math.log(value/capital)*365/days) : NaN,
    volatility:deviation*Math.sqrt(365),
    sharpe:deviation>0 ? (mean-dailyRiskFree)/deviation*Math.sqrt(365) : NaN,
    maxDrawdown, worst:sorted[0],
    historicalVar:days>=60 ? Math.max(0,-sorted[tailSize-1]) : NaN, curve
  };
};
