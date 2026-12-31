#!/usr/bin/env python3
"""Fetch free market data for the AI Finance Dashboard (stdlib only).

Sources (all verified 2026-12-18, no API key):
- Yahoo Finance chart/spark: TW/US stocks, ETFs, indices, futures, FX, yields
- FRED fredgraph.csv: macro, spreads, yields
- CBOE daily price CSVs: VIX family
- US Treasury daily par yield curve XML
- TWSE OpenAPI: Taiwan full-market quotes + valuation
- RSS: MarketWatch / BBC / Federal Reserve headlines
Browser-side live sources (Binance, CoinGecko, DefiLlama, ...) are fetched
by the page itself; this script only handles no-CORS sources.
"""
import argparse, csv, gzip, io, json, re, sys, time, math, urllib.request, urllib.parse
from zoneinfo import ZoneInfo
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept": "application/json,text/plain,*/*", "Accept-Language": "en-US,en;q=0.9"}
NOW = datetime.now(timezone.utc)

# ---------------------------------------------------------------- universe
# (symbol, name, category, subcategory, currency)
U = []
def add(cat, sub, ccy, rows):
    for sym, name in rows:
        U.append(dict(sym=sym, name=name, cat=cat, sub=sub, ccy=ccy))

add("tw", "指數與ETF", "TWD", [
    ("^TWII","加權指數"),("0050.TW","元大台灣50"),("006208.TW","富邦台50"),("0056.TW","元大高股息"),
    ("00878.TW","國泰永續高股息"),("00919.TW","群益台灣精選高息"),("00929.TW","復華台灣科技優息"),
    ("00713.TW","元大台灣高息低波"),("00881.TW","國泰台灣5G+"),("0052.TW","富邦科技"),
    ("00631L.TW","元大台灣50正2"),("00632R.TW","元大台灣50反1"),("00679B.TWO","元大美債20年"),
    ("00687B.TWO","國泰20年美債"),("00680L.TW","元大美債20正2"),("00751B.TWO","元大AAA至A公司債"),
    ("00830.TW","國泰費城半導體"),("00662.TW","富邦NASDAQ"),("00646.TW","元大S&P500"),
    ("00757.TW","統一FANG+"),("00893.TW","國泰智能電動車"),("00910.TW","第一金太空衛星"),
])
add("tw", "大型股", "TWD", [
    ("2330.TW","台積電"),("2317.TW","鴻海"),("2454.TW","聯發科"),("2308.TW","台達電"),
    ("2382.TW","廣達"),("2303.TW","聯電"),("2412.TW","中華電"),("2881.TW","富邦金"),
    ("2882.TW","國泰金"),("2886.TW","兆豐金"),("2891.TW","中信金"),("2892.TW","第一金"),
    ("5880.TW","合庫金"),("3711.TW","日月光投控"),("2345.TW","智邦"),("3034.TW","聯詠"),
    ("2379.TW","瑞昱"),("3008.TW","大立光"),("6505.TW","台塑化"),("1301.TW","台塑"),
    ("1303.TW","南亞"),("2002.TW","中鋼"),("1101.TW","台泥"),("1216.TW","統一"),
    ("2207.TW","和泰車"),("2603.TW","長榮"),("2609.TW","陽明"),("2615.TW","萬海"),
    ("3231.TW","緯創"),("2357.TW","華碩"),("2356.TW","英業達"),("2377.TW","微星"),
    ("2395.TW","研華"),("2327.TW","國巨"),("3037.TW","欣興"),("6669.TW","緯穎"),
    ("3661.TW","世芯-KY"),("3443.TW","創意"),("6415.TW","矽力-KY"),("3017.TW","奇鋐"),
    ("2376.TW","技嘉"),("2353.TW","宏碁"),("4938.TW","和碩"),("2474.TW","可成"),
    ("2912.TW","統一超"),("9904.TW","寶成"),("2105.TW","正新"),("1590.TW","亞德客-KY"),
])
add("tw", "上櫃", "TWD", [
    ("6488.TWO","環球晶"),("5274.TWO","信驊"),("8069.TWO","元太"),("3105.TWO","穩懋"),
    ("6182.TWO","合晶"),("8299.TWO","群聯"),("3260.TWO","威剛"),("3529.TWO","力旺"),
    ("4979.TWO","華星光"),("5483.TWO","中美晶"),("6147.TWO","頎邦"),("8358.TWO","金居"),
])
add("us", "ETF", "USD", [
    ("SPY","S&P 500 ETF"),("QQQ","Nasdaq 100 ETF"),("DIA","道瓊 ETF"),("IWM","Russell 2000 ETF"),
    ("VTI","全美市場 ETF"),("VOO","Vanguard S&P 500"),("XLK","科技類股"),("XLF","金融類股"),
    ("XLE","能源類股"),("XLV","醫療類股"),("XLY","非必需消費"),("XLP","必需消費"),
    ("XLI","工業類股"),("XLB","原物料類股"),("XLU","公用事業"),("XLRE","不動產類股"),
    ("XLC","通訊類股"),("SMH","半導體 ETF"),("SOXX","半導體 ETF iShares"),("ARKK","ARK 創新"),
    ("XBI","生技 ETF"),("KRE","地區銀行"),("VNQ","REITs ETF"),("EEM","新興市場"),
    ("EFA","已開發市場"),("EWJ","日本 ETF"),("EWT","台灣 ETF"),("FXI","中國大型股"),
    ("KWEB","中國網路"),("GLD","黃金 ETF"),("SLV","白銀 ETF"),("GDX","金礦股"),
    ("USO","原油 ETF"),("UNG","天然氣 ETF"),("COPX","銅礦股"),("URA","鈾礦 ETF"),
    ("LIT","鋰電池 ETF"),("TAN","太陽能 ETF"),("IBIT","比特幣現貨 ETF"),("GBTC","灰度比特幣信託"),
    ("SCHD","高股息 ETF"),("JEPI","收益型 ETF"),("VIG","股息成長"),("MTUM","動量因子"),
    ("QUAL","品質因子"),("USMV","低波動因子"),
])
add("us", "大型股", "USD", [
    ("AAPL","Apple"),("MSFT","Microsoft"),("NVDA","NVIDIA"),("AMZN","Amazon"),
    ("GOOGL","Alphabet"),("META","Meta"),("AVGO","Broadcom"),("TSLA","Tesla"),
    ("BRK-B","Berkshire Hathaway"),("JPM","JPMorgan"),("V","Visa"),("MA","Mastercard"),
    ("UNH","UnitedHealth"),("XOM","Exxon Mobil"),("WMT","Walmart"),("PG","P&G"),
    ("JNJ","Johnson & Johnson"),("HD","Home Depot"),("COST","Costco"),("NFLX","Netflix"),
    ("AMD","AMD"),("CRM","Salesforce"),("ORCL","Oracle"),("BAC","Bank of America"),
    ("CVX","Chevron"),("ABBV","AbbVie"),("KO","Coca-Cola"),("PEP","PepsiCo"),
    ("MRK","Merck"),("ACN","Accenture"),("MCD","McDonald's"),("CSCO","Cisco"),
    ("ADBE","Adobe"),("LIN","Linde"),("TMO","Thermo Fisher"),("ABT","Abbott"),
    ("WFC","Wells Fargo"),("DIS","Disney"),("TXN","Texas Instruments"),("QCOM","Qualcomm"),
    ("AMGN","Amgen"),("INTU","Intuit"),("IBM","IBM"),("CAT","Caterpillar"),
    ("GS","Goldman Sachs"),("MS","Morgan Stanley"),("BLK","BlackRock"),("SCHW","Charles Schwab"),
    ("PLTR","Palantir"),("APP","AppLovin"),("MU","Micron"),("LRCX","Lam Research"),
    ("AMAT","Applied Materials"),("KLAC","KLA"),("SNPS","Synopsys"),("CDNS","Cadence"),
    ("ANET","Arista"),("MRVL","Marvell"),("ARM","Arm"),("SMCI","Super Micro"),
    ("MSTR","MicroStrategy"),("COIN","Coinbase"),("HOOD","Robinhood"),("PYPL","PayPal"),
    ("SHOP","Shopify"),("UBER","Uber"),("ABNB","Airbnb"),("INTC","Intel"),
    ("TSM","台積電 ADR"),("ASML","ASML"),("BABA","阿里巴巴 ADR"),("PDD","拼多多 ADR"),
    ("NVO","Novo Nordisk"),("LLY","Eli Lilly"),("GE","GE Aerospace"),("RTX","RTX"),
    ("HON","Honeywell"),("LOW","Lowe's"),("SBUX","Starbucks"),("NOW","ServiceNow"),
    ("PANW","Palo Alto"),("CRWD","CrowdStrike"),("DDOG","Datadog"),("SNOW","Snowflake"),
])
add("index", "全球指數", "USD", [
    ("^GSPC","S&P 500"),("^IXIC","Nasdaq 綜合"),("^DJI","道瓊工業"),("^RUT","Russell 2000"),
    ("^VIX","VIX 恐慌指數"),("^FTSE","英國 FTSE 100"),("^GDAXI","德國 DAX"),("^FCHI","法國 CAC 40"),
    ("^STOXX50E","歐洲 Stoxx 50"),("^N225","日經 225"),("^HSI","香港恆生"),("000001.SS","上證指數"),
    ("399001.SZ","深證成指"),("^KS11","韓國 KOSPI"),("^AXJO","澳洲 ASX 200"),("^BSESN","印度 Sensex"),
    ("^NSEI","印度 Nifty 50"),("^STI","新加坡海峽時報"),("^JKSE","印尼綜合"),("^KLSE","馬來西亞 KLCI"),
    ("^GSPTSE","加拿大 TSX"),("^BVSP","巴西 Bovespa"),("^MXX","墨西哥 IPC"),("^TA125.TA","以色列 TA-125"),
])
add("futures", "股指期貨", "USD", [("ES=F","S&P 500 期貨"),("NQ=F","Nasdaq 100 期貨"),("YM=F","道瓊期貨"),("RTY=F","Russell 2000 期貨")])
add("futures", "能源", "USD", [("CL=F","WTI 原油"),("BZ=F","布蘭特原油"),("NG=F","天然氣"),("RB=F","汽油"),("HO=F","熱燃油")])
add("futures", "金屬", "USD", [("GC=F","黃金"),("SI=F","白銀"),("HG=F","銅"),("PL=F","白金"),("PA=F","鈀金")])
add("futures", "農產品", "USD", [
    ("ZW=F","小麥"),("ZC=F","玉米"),("ZS=F","大豆"),("ZL=F","黃豆油"),("ZM=F","黃豆粉"),
    ("KC=F","咖啡"),("SB=F","糖"),("CC=F","可可"),("CT=F","棉花"),("OJ=F","柳橙汁"),
])
add("futures", "畜產與其他", "USD", [("LE=F","活牛"),("HE=F","瘦豬"),("GF=F","飼牛"),("DX-Y.NYB","美元指數"),("BTC=F","比特幣期貨"),("ETH=F","以太幣期貨")])
add("fx", "主要貨幣對", "USD", [
    ("TWD=X","美元/台幣"),("JPY=X","美元/日圓"),("EURUSD=X","歐元/美元"),("GBPUSD=X","英鎊/美元"),
    ("AUDUSD=X","澳幣/美元"),("NZDUSD=X","紐幣/美元"),("USDCHF=X","美元/瑞郎"),("USDCAD=X","美元/加幣"),
    ("CNY=X","美元/人民幣"),("HKD=X","美元/港幣"),("KRW=X","美元/韓元"),("SGD=X","美元/新幣"),
    ("INR=X","美元/盧比"),("MXN=X","美元/披索"),("BRL=X","美元/雷亞爾"),("ZAR=X","美元/蘭特"),
    ("TRY=X","美元/里拉"),("PLN=X","美元/茲羅提"),("THB=X","美元/泰銖"),("IDR=X","美元/印尼盾"),
    ("PHP=X","美元/披索(菲)"),("VND=X","美元/越南盾"),
])
add("bonds", "公債殖利率", "%", [("^IRX","美國 13週國庫券"),("^FVX","美國 5年公債"),("^TNX","美國 10年公債"),("^TYX","美國 30年公債")])
add("bonds", "債券 ETF", "USD", [
    ("TLT","20年+ 美債"),("IEF","7-10年 美債"),("SHY","1-3年 美債"),("BIL","1-3月國庫券"),
    ("LQD","投資級公司債"),("HYG","高收益債"),("JNK","高收益債 SPDR"),("EMB","新興市場債"),
    ("AGG","綜合債券"),("BND","Vanguard 綜合債"),("TIP","抗通膨債"),("MUB","市政債"),
    ("VCIT","中期公司債"),("VCSH","短期公司債"),("ANGL","墮落天使債"),
])

# Actual quote currency per symbol (indices are not USD; FX ccy is the
# quote currency of the pair, e.g. TWD=X is quoted in TWD per USD).
CCY_OVERRIDE = {
    "^VIX": "點", "^FTSE": "GBP", "^GDAXI": "EUR", "^FCHI": "EUR",
    "^STOXX50E": "EUR", "^N225": "JPY", "^HSI": "HKD", "000001.SS": "CNY",
    "399001.SZ": "CNY", "^KS11": "KRW", "^AXJO": "AUD", "^BSESN": "INR",
    "^NSEI": "INR", "^STI": "SGD", "^JKSE": "IDR", "^KLSE": "MYR",
    "^GSPTSE": "CAD", "^BVSP": "BRL", "^MXX": "MXN", "^TA125.TA": "ILS",
    "DX-Y.NYB": "點",
    "TWD=X": "TWD", "JPY=X": "JPY", "EURUSD=X": "USD", "GBPUSD=X": "USD",
    "AUDUSD=X": "USD", "NZDUSD=X": "USD", "USDCHF=X": "CHF",
    "USDCAD=X": "CAD", "CNY=X": "CNY", "HKD=X": "HKD", "KRW=X": "KRW",
    "SGD=X": "SGD", "INR=X": "INR", "MXN=X": "MXN", "BRL=X": "BRL",
    "ZAR=X": "ZAR", "TRY=X": "TRY", "PLN=X": "PLN", "THB=X": "THB",
    "IDR=X": "IDR", "PHP=X": "PHP", "VND=X": "VND",
}
for _row in U:
    if _row["sym"] in CCY_OVERRIDE:
        _row["ccy"] = CCY_OVERRIDE[_row["sym"]]

def slug(sym):
    return re.sub(r"[^A-Za-z0-9]+", "_", sym).strip("_")

for row in U:
    row["slug"] = slug(row["sym"])

FRED = [
    ("DGS3MO","3個月公債殖利率","%"),("DGS2","2年公債殖利率","%"),("DGS5","5年公債殖利率","%"),
    ("DGS10","10年公債殖利率","%"),("DGS30","30年公債殖利率","%"),("T10Y2Y","10年-2年利差","%"),
    ("T10Y3M","10年-3個月利差","%"),("DFII10","10年實質殖利率","%"),("T5YIE","5年損益兩平通膨","%"),
    ("BAMLH0A0HYM2","高收益債利差","%"),("BAMLC0A0CM","投資級債利差","%"),
    ("CPIAUCSL","CPI 消費者物價指數","指數"),("CPILFESL","核心 CPI","指數"),("PCEPI","PCE 物價指數","指數"),
    ("UNRATE","失業率","%"),("PAYEMS","非農就業人口","千人"),("FEDFUNDS","聯邦基金利率(月)","%"),
    ("DFF","聯邦基金利率(日)","%"),("SOFR","SOFR","%"),("M2SL","M2 貨幣供給","十億美元"),
    ("GDP","名目 GDP","十億美元，季調年率"),("GDPC1","實質 GDP","十億2017年美元，季調年率"),("INDPRO","工業生產指數","指數"),
    ("RSAFS","零售銷售","百萬美元"),("ICSA","初領失業金人數","人"),("UMCSENT","密大消費者信心","指數"),
    ("HOUST","房屋開工","千戶"),("MORTGAGE30US","30年房貸利率","%"),("WALCL","Fed 資產負債表","百萬美元"),
    ("RRPONTSYD","隔夜逆回購","十億美元"),("NFCI","芝加哥金融情勢指數","指數"),
    ("STLFSI4","聖路易金融壓力指數","指數"),("VIXCLS","VIX 收盤(FRED)","指數"),
    ("DTWEXBGS","美元廣義指數","指數"),("DEXTAUS","美元/台幣(FRED)","TWD"),
    ("DCOILWTICO","WTI 原油現貨","USD"),("DGS1","1年公債殖利率","%"),("DGS7","7年公債殖利率","%"),
    ("DGS20","20年公債殖利率","%"),("BAMLC0A4CBBB","BBB 公司債利差","%"),
    ("PSAVERT","個人儲蓄率","%"),("DSPIC96","實質可支配所得","十億2017年美元，季調年率"),
    ("TCU","產能利用率","%"),("CPALTT01USM657N","CPI 月增率(OECD，未季調；停更)","%"),
]
CBOE = ["VIX","VIX9D","VIX3M","VVIX","SKEW","OVX","GVZ","VXN","SPX"]

# ---------------------------------------------------------------- helpers
def get(url, timeout=30, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def get_json(url, timeout=30):
    try:
        return json.loads(get(url, timeout))
    except Exception:
        # Use the OS curl TLS trust store if urllib cannot connect.
        return json.loads(get_curl(url, timeout))

def get_curl(url, timeout=40):
    import subprocess
    out = subprocess.run(["curl","-s","--fail","--max-time",str(timeout),
                          "-H","User-Agent: "+UA["User-Agent"], url],
                         capture_output=True, timeout=timeout+15)
    if out.returncode != 0 or not out.stdout:
        raise RuntimeError(f"curl exit {out.returncode}")
    return out.stdout

def save_json(name, obj):
    DATA.mkdir(parents=True, exist_ok=True)
    p = DATA / name
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(p)
    print(f"wrote {name} ({p.stat().st_size//1024} KB)")

def stamp():
    return NOW.strftime("%Y-%m-%dT%H:%M:%SZ")

def load_previous(name):
    """Previous published data file, used to retain series a source
    temporarily fails to return instead of overwriting them with empty."""
    try:
        return json.loads((DATA / name).read_text(encoding="utf-8"))
    except Exception:
        return {}

def r4(x):
    return None if x is None else round(float(x), 4)

# ---------------------------------------------------------------- yahoo
YHOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

def yahoo_chart(sym, years=12):
    p2 = int(NOW.timestamp())
    p1 = p2 - int(years * 365.25 * 86400)
    q = urllib.parse.urlencode(dict(period1=p1, period2=p2, interval="1d", events="div,split"))
    last = None
    for i, host in enumerate(YHOSTS):
        url = f"https://{host}/v8/finance/chart/{urllib.parse.quote(sym, safe='')}?{q}"
        for getter in (lambda u: get_json(u, 30),
                       lambda u: json.loads(get_curl(u, 30))):
            try:
                return getter(url)
            except Exception as e:
                last = e; time.sleep(0.6 + i)
    raise last


def session_date(ts, meta):
    if ts is None:
        return None
    try:
        zone = ZoneInfo(meta.get("exchangeTimezoneName", "UTC"))
    except Exception:
        zone = timezone(timedelta(seconds=meta.get("gmtoffset", 0)))
    return datetime.fromtimestamp(ts, zone).date().isoformat()

def valid_bar(o, h, l, c):
    if not all(isinstance(x, (int, float)) and math.isfinite(x) for x in (o,h,l,c)):
        return False
    # Negative settlement is possible for futures; a zero OHLC placeholder is not.
    eps = max(abs(o),abs(h),abs(l),abs(c),1)*1e-7
    return not (o == h == l == 0) and h + eps >= max(o,c,l) and l - eps <= min(o,c,h)

def quote_from_bars(meta, pairs, old=None):
    """Compare exchange-session dates, never price proximity."""
    old = old or {}
    ts = meta.get("regularMarketTime")
    day = session_date(ts, meta)
    price = meta.get("regularMarketPrice")
    if price is None or day is None:
        raise ValueError("quote price/session unavailable")
    by_day = {d:c for d,c in pairs if d and c is not None}
    prior = sorted({d for d,c in pairs if d and d<day})
    prior_day=prior[-1] if prior else None
    prev = by_day.get(prior_day)
    # A fresh prior-session quote can bridge a missing spark bar, but only
    # if it is independently known to be an official final close.
    if old.get("session") == "closed" and old.get("lastDate") and old["lastDate"] < day:
        if not prior or old["lastDate"] > max(prior):
            prev = old.get("price");prior_day=old.get("lastDate")
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    end = regular.get("end")
    closed = bool(end and session_date(end,meta)==day and NOW.timestamp()>=end and ts>=end-300)
    out = dict(price=r4(price),prev=r4(prev),prevDate=prior_day,time=ts,lastDate=day,
        session="closed" if closed else "snapshot",source="Yahoo Finance",
        dayHigh=r4(meta.get("regularMarketDayHigh")),dayLow=r4(meta.get("regularMarketDayLow")),
        vol=meta.get("regularMarketVolume"),hi52=r4(meta.get("fiftyTwoWeekHigh")),
        lo52=r4(meta.get("fiftyTwoWeekLow")),spark=[r4(by_day[d]) for d in sorted(by_day) if d<=day][-30:],
        chg=None,chgPct=None)
    if prev is not None:
        out["chg"]=r4(price-prev)
        if prev>0: out["chgPct"]=r4((price/prev-1)*100)
    return out

def prefer_quote(old, new):
    old=old or {}
    if new.get("session")=="historical" and (new.get("lastDate") or "")>(old.get("lastDate") or ""):
        return new
    if old and (old.get("time") or 0) > (new.get("time") or 0):
        return old
    if old and old.get("source")=="TWSE official close" and old.get("lastDate")==new.get("lastDate"):
        return old
    return new

def parse_chart(payload):
    res = payload["chart"]["result"][0]
    meta, ts = res["meta"], res.get("timestamp") or []
    q = res["indicators"]["quote"][0]
    adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose")
    records, pairs = {}, []
    rejected, incomplete = 0, 0
    current = session_date(NOW.timestamp(), meta)
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    end = regular.get("end")
    for i,t in enumerate(ts):
        day = session_date(t,meta)
        close = q["close"][i]
        pairs.append((day,close))
        # Current session must be complete; conservative for uncertain
        # exchange sessions (FX/futures still trading past a calendar date).
        if day>=current and not (end and session_date(end,meta)==day and NOW.timestamp()>=end and (meta.get("regularMarketTime") or 0)>=end-300):
            incomplete += 1
            continue
        o,h,l = (q[k][i] for k in ("open","high","low"))
        a = adj[i] if adj and i<len(adj) else None
        if not valid_bar(o,h,l,close) or a is None or not math.isfinite(a):
            rejected += 1
            continue
        if day in records: rejected += 1
        records[day]=(r4(o),r4(h),r4(l),r4(close),q["volume"][i],r4(a))
    dates=sorted(records)
    hist=dict(dates=dates, quality=dict(rejected=rejected,incomplete=incomplete,complete_through=dates[-1] if dates else None))
    for i,k in enumerate(("o","h","l","c","v","adj")):
        hist[k]=[records[d][i] for d in dates]
    try:
        quote=quote_from_bars(meta,pairs)
    except ValueError:
        if not dates: raise
        quote=dict(price=hist["c"][-1],prev=None,chg=None,chgPct=None,time=None,lastDate=dates[-1],session="historical",source="Yahoo Finance historical last",spark=hist["c"][-30:])
    return quote,hist

def historical_fallback(row):
    try:
        data=json.loads(gzip.decompress((DATA/"history"/f"{row['slug']}.json.gz").read_bytes()))
        day=data["dates"][-1]
        price=data["c"][-1]
        if price is None: return None
        return dict(price=price,prev=None,chg=None,chgPct=None,time=None,lastDate=day,
                    session="historical",source="Yahoo Finance historical last",spark=data["c"][-30:])
    except Exception:
        return None
def fetch_history():
    (DATA / "history").mkdir(parents=True, exist_ok=True)
    quotes, ok, fail = load_previous("quotes.json").get("quotes", {}), 0, []
    def job(row):
        try:
            quote, hist = parse_chart(yahoo_chart(row["sym"]))
            if len(hist["dates"]) < 30:
                raise ValueError(f"only {len(hist['dates'])} bars")
            blob = gzip.compress(json.dumps(
                dict(sym=row["sym"], name=row["name"], cat=row["cat"], ccy=row["ccy"],
                     updated_at=stamp(), **hist),
                ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
            (DATA / "history" / f"{row['slug']}.json.gz").write_bytes(blob)
            return row["sym"], quote, None
        except Exception as e:
            return row["sym"], None, str(e)[:120]
    with ThreadPoolExecutor(max_workers=4) as ex:
        for sym, quote, err in ex.map(job, U):
            if quote:
                quotes[sym] = prefer_quote(quotes.get(sym), quote); ok += 1
            else:
                fail.append((sym, err))
                if sym not in quotes:
                    fallback=historical_fallback(next(r for r in U if r["sym"]==sym))
                    if fallback: quotes[sym]=fallback
    print(f"history ok={ok} fail={len(fail)} {fail[:8]}")
    if ok < len(U) * 0.5:
        print("ERROR: Yahoo history mostly failed; keeping previous quotes.json")
        return ok
    save_json("quotes.json", dict(updated_at=stamp(), source="Yahoo Finance chart",
                                  quotes=quotes))
    return ok

def fetch_quotes():
    """Light refresh: spark batches of 20 (1mo closes + latest price)."""
    quotes = {}
    try:
        old = json.loads((DATA / "quotes.json").read_text(encoding="utf-8"))
        quotes = old.get("quotes", {})
    except Exception:
        pass
    syms = [r["sym"] for r in U]
    updated = set()  # symbols actually refreshed this run
    for i in range(0, len(syms), 20):
        batch = syms[i:i + 20]
        q = urllib.parse.urlencode(dict(symbols=",".join(batch), range="1mo", interval="1d"))
        for host in YHOSTS:
            url = f"https://{host}/v7/finance/spark?{q}"
            for getter in (lambda u: get_json(u, 30),
                           lambda u: json.loads(get_curl(u, 30))):
                try:
                    payload = getter(url); break
                except Exception:
                    payload = None; time.sleep(0.6)
            if payload:
                break
        if not payload:
            continue
        for item in (payload.get("spark", {}).get("result") or []):
            try:
                resp = item["response"][0]; meta = resp["meta"]
                vals = resp["indicators"]["quote"][0]["close"]
                pairs = [(session_date(t,meta),v) for t,v in zip(resp.get("timestamp") or [], vals)]
                sym=item["symbol"]
                candidate=quote_from_bars(meta,pairs,quotes.get(sym))
                quotes[sym]=prefer_quote(quotes.get(sym),candidate)
                updated.add(sym)
            except Exception:
                continue
        time.sleep(0.4)
    fresh = len(updated)  # only symbols refreshed this run count
    if fresh < len(U) * 0.5:
        print(f"ERROR: spark quotes mostly failed ({fresh} updated); "
              "keeping previous file and its timestamp")
        return
    for row in U:
        if row["sym"] not in quotes:
            fallback=historical_fallback(row)
            if fallback: quotes[row["sym"]]=fallback
    save_json("quotes.json", dict(updated_at=stamp(), source="Yahoo Finance spark",
                                  quotes=quotes))
    print(f"quotes refreshed: {fresh} updated, {len(quotes)} total")

# ---------------------------------------------------------------- macro
def fetch_fred():
    """Batch request (<=10 series) returns a ZIP of wide CSVs; far faster
    and gentler than one request per series, which FRED throttles."""
    import zipfile
    meta={sid:(name,unit) for sid,name,unit in FRED}
    series={}
    ids=[sid for sid,_,_ in FRED]
    for i in range(0,len(ids),10):
        batch=ids[i:i+10]
        url="https://fred.stlouisfed.org/graph/fredgraph.csv?id="+",".join(batch)
        raw=None
        for attempt in range(3):
            try:
                raw=get(url,25); break
            except Exception as e:
                print("fred batch retry",batch[0],e)
                # FRED sometimes stalls on urllib; curl is a reliable fallback
                try:
                    import subprocess
                    raw=subprocess.run(["curl","-s","--max-time","60",url],
                                       capture_output=True,timeout=70).stdout or None
                    if raw:
                        break
                except Exception:
                    pass
                time.sleep(5)
        if not raw:
            print("fred batch failed",batch); continue
        try:
            if raw[:2]!=b"PK":
                # plain wide CSV
                rows=list(csv.reader(io.StringIO(raw.decode("utf-8","ignore"))))
                head=rows[0][1:]
                for col,sid in enumerate(head,1):
                    if sid not in meta:
                        continue
                    dates=[]; vals=[]
                    for r in rows[1:]:
                        if len(r)>col and r[col] not in ("",".") and r[0]>="2000-01-01":
                            try:
                                vals.append(float(r[col])); dates.append(r[0])
                            except ValueError:
                                pass
                    if vals:
                        name,unit=meta[sid]
                        series[sid]=dict(name=name,unit=unit,dates=dates[-4000:],values=vals[-4000:])
                time.sleep(1); continue
            z=zipfile.ZipFile(io.BytesIO(raw))
            for fname in z.namelist():
                if not fname.endswith(".csv"):
                    continue
                rows=list(csv.reader(io.StringIO(z.read(fname).decode("utf-8","ignore"))))
                if not rows:
                    continue
                head=rows[0][1:]
                for col,sid in enumerate(head,1):
                    if sid not in meta:
                        continue
                    dates=[]; vals=[]
                    for r in rows[1:]:
                        if len(r)>col and r[col] not in ("",".") and r[0]>="2000-01-01":
                            try:
                                vals.append(float(r[col])); dates.append(r[0])
                            except ValueError:
                                pass
                    if vals:
                        name,unit=meta[sid]
                        series[sid]=dict(name=name,unit=unit,
                                         dates=dates[-4000:],values=vals[-4000:])
        except Exception as e:
            print("fred zip parse fail",batch,e)
        time.sleep(1)
    missing=[s for s in ids if s not in series]
    if missing:
        print("fred missing",missing)
    previous = load_previous("fred.json").get("series", {})
    if not series and previous:
        print("ERROR: FRED returned no series; keeping previous file")
        return
    retained = [s for s in missing if s in previous]
    for sid in retained:
        series[sid] = {**previous[sid], "name":meta[sid][0], "unit":meta[sid][1]}
    if retained:
        print("fred retained from previous:", retained)
    save_json("fred.json", dict(updated_at=stamp(), source="FRED (Federal Reserve Bank of St. Louis)",
                                series=series))
    print(f"fred series: {len(series)}")

def fetch_cboe():
    series = {}
    for name in CBOE:
        try:
            raw = get(f"https://cdn-api.cboe.com/api/global/us_indices/daily_prices/{name}_History.csv",
                      40).decode("utf-8", "ignore")
            rows = list(csv.reader(io.StringIO(raw)))
            head = [h.strip().upper() for h in rows[0]]
            ci = head.index("CLOSE") if "CLOSE" in head else len(head) - 1
            dates, vals = [], []
            for r in rows[1:]:
                try:
                    d = datetime.strptime(r[0].strip(), "%m/%d/%Y").strftime("%Y-%m-%d")
                    vals.append(float(r[ci])); dates.append(d)
                except Exception:
                    continue
            series[name] = dict(dates=dates[-6000:], values=vals[-6000:])
        except Exception as e:
            print("cboe fail", name, e)
    previous = load_previous("cboe.json").get("series", {})
    if not series and previous:
        print("ERROR: CBOE returned no series; keeping previous file")
        return
    for name, old in previous.items():
        series.setdefault(name, old)
    save_json("cboe.json", dict(updated_at=stamp(), source="CBOE", series=series))
    print(f"cboe series: {len(series)}")

def fetch_curve():
    rows = []
    months = []
    y, m = NOW.year, NOW.month
    for _ in range(14):
        months.append(f"{y}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    ns = {"a": "http://www.w3.org/2005/Atom", "m": "http://schemas.microsoft.com/ado/2007/08/dataservices/metadata",
          "d": "http://schemas.microsoft.com/ado/2007/08/dataservices"}
    keys = ["BC_1MONTH","BC_2MONTH","BC_3MONTH","BC_4MONTH","BC_6MONTH","BC_1YEAR","BC_2YEAR",
            "BC_3YEAR","BC_5YEAR","BC_7YEAR","BC_10YEAR","BC_20YEAR","BC_30YEAR"]
    for month in months:
        try:
            raw = get("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
                      f"pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month={month}", 40)
            root = ET.fromstring(raw)
            for entry in root.findall("a:entry", ns):
                props = entry.find("a:content/m:properties", ns)
                if props is None:
                    continue
                row = {}
                for k in ["NEW_DATE"] + keys:
                    el = props.find(f"d:{k}", ns)
                    row[k] = el.text if el is not None else None
                if row["NEW_DATE"]:
                    row["date"] = row.pop("NEW_DATE")[:10]
                    for k in keys:
                        row[k] = float(row[k]) if row[k] else None
                    rows.append(row)
        except Exception as e:
            print("curve fail", month, e)
    rows.sort(key=lambda r: r["date"])
    previous_rows = load_previous("curve.json").get("rows", [])
    if len(rows) < len(previous_rows) * 0.5:
        print(f"ERROR: Treasury curve mostly failed ({len(rows)} rows); keeping previous file")
        return
    save_json("curve.json", dict(updated_at=stamp(), source="U.S. Department of the Treasury",
                                 tenors=["1M","2M","3M","4M","6M","1Y","2Y","3Y","5Y","7Y","10Y","20Y","30Y"],
                                 keys=keys, rows=rows))
    print(f"curve rows: {len(rows)}")

def roc_date(s):
    s = str(s).strip()
    if len(s) == 7 and s.isdigit():
        return f"{int(s[:3]) + 1911}-{s[3:5]}-{s[5:]}"
    return s


def twse_num(x):
    try:
        return float(str(x).replace(",",""))
    except (TypeError,ValueError):
        return None

def signed_twse(sign, value):
    amount=twse_num(value)
    token=re.sub(r"<[^>]*>","",str(sign)).strip()
    if amount is None: return None
    if token=="-": return -abs(amount)
    if token=="+" or amount==0: return abs(amount)
    return None  # ex-rights or unknown sign; do not fabricate change

def official_twse_report(payload):
    if payload.get("stat")!="OK": return None
    day=datetime.strptime(payload["date"],"%Y%m%d").date().isoformat()
    stocks=[]; index=None
    for table in payload.get("tables",[]):
        fields=table.get("fields") or []
        if "證券代號" in fields and "收盤價" in fields:
            for values in table.get("data",[]):
                r=dict(zip(fields,values))
                close=twse_num(r.get("收盤價"))
                if close is None: continue
                stocks.append(dict(code=r["證券代號"],name=r["證券名稱"],close=close,
                    chg=signed_twse(r.get("漲跌(+/-)"),r.get("漲跌價差")),
                    open=twse_num(r.get("開盤價")),high=twse_num(r.get("最高價")),
                    low=twse_num(r.get("最低價")),vol=twse_num(r.get("成交股數")),
                    amount=twse_num(r.get("成交金額")),pe=twse_num(r.get("本益比")),peDate=day))
        if "指數" in fields and "收盤指數" in fields:
            for values in table.get("data",[]):
                r=dict(zip(fields,values))
                if r["指數"]=="發行量加權股價指數":
                    index=dict(close=twse_num(r["收盤指數"]),
                        chg=signed_twse(r.get("漲跌(+/-)"),r.get("漲跌點數")))
    return (day,stocks,index) if stocks else None

def overlay_twse_quotes(day,rows,index):
    quotes=load_previous("quotes.json").get("quotes",{})
    close_ts=int(datetime.fromisoformat(day+"T13:30:00+08:00").timestamp())
    bysym={r["code"]+".TW":r for r in rows}
    if index: bysym["^TWII"]=index
    touched=0
    for row in U:
        sym=row["sym"]
        r=bysym.get(sym)
        if not r or r.get("close") is None: continue
        old=quotes.get(sym,{})
        if (old.get("lastDate") or "")>day: continue
        price=r["close"]; chg=r.get("chg")
        prev=price-chg if chg is not None else None
        # Yahoo 52-week statistics have their own provider/session time.
        same=old.get("lastDate")==day
        q=dict(price=price,prev=prev,chg=chg,
            chgPct=r4(chg/prev*100) if chg is not None and prev and prev>0 else None,
            time=close_ts,lastDate=day,session="closed",source="TWSE official close",
            dayHigh=r.get("high"),dayLow=r.get("low"),vol=r.get("vol"),
            hi52=old.get("hi52") if same else None,lo52=old.get("lo52") if same else None,
            spark=old.get("spark") or [])
        # Replace rather than append if the latest spark already refers to this session.
        if q["spark"] and same: q["spark"]=q["spark"][:-1]+[price]
        elif q["spark"]: q["spark"]=(q["spark"]+[price])[-30:]
        quotes[sym]=q; touched+=1
    if touched:
        save_json("quotes.json",dict(updated_at=stamp(),source="Yahoo Finance + TWSE official close",quotes=quotes))
    return touched


def reconcile_twse_history(reports):
    """Use final exchange OHLC/volume; never guess an adjusted value.
    A missing day is filled only if both adjacent adjustment factors and
    official reference closes support an unchanged adjustment basis.
    """
    by_date={d:{r["code"]+".TW":r for r in rows} for d,rows,_ in reports}
    days=sorted(by_date)
    corrections=0; fills=0
    for row in U:
        sym=row["sym"]
        if not sym.endswith(".TW"): continue
        path=DATA/"history"/f"{row['slug']}.json.gz"
        try:
            h=json.loads(gzip.decompress(path.read_bytes()))
            fields=("o","h","l","c","v","adj")
            bars={d:[h[k][i] for k in fields] for i,d in enumerate(h["dates"])}
            used=set(h.get("quality",{}).get("official_dates",[]))
            changed=False
            for d in days:
                r=by_date[d].get(sym)
                if not r or not valid_bar(r.get("open"),r.get("high"),r.get("low"),r.get("close")):
                    continue
                close=r["close"]
                cur=bars.get(d)
                if cur and cur[3]>0 and cur[5] is not None and cur[5]>0:
                    factor=cur[5]/cur[3]
                elif not cur:
                    p=[x for x in bars if x<d]; n=[x for x in bars if x>d]
                    if not p or not n: continue
                    pd,nd=max(p),min(n)
                    before,after=bars[pd],bars[nd]
                    next_report=by_date.get(nd,{}).get(sym)
                    if (datetime.fromisoformat(d)-datetime.fromisoformat(pd)).days>7: continue
                    if not next_report or r.get("chg") is None or next_report.get("chg") is None: continue
                    if not all(x is not None and x>0 for x in (before[3],before[5],after[3],after[5])): continue
                    f0,f1=before[5]/before[3],after[5]/after[3]
                    if not math.isclose(f0,f1,rel_tol=1e-5): continue
                    if abs(close-r["chg"]-before[3])>0.011: continue
                    if abs(next_report["close"]-next_report["chg"]-close)>0.011: continue
                    factor=f0; fills+=1
                else: continue
                new=[r["open"],r["high"],r["low"],close,r.get("vol"),r4(close*factor)]
                if new!=cur:
                    bars[d]=new;changed=True;corrections+=1
                used.add(d)
            if changed or set(h.get("quality",{}).get("official_dates",[]))!=used:
                h["dates"]=sorted(bars)
                for i,k in enumerate(fields): h[k]=[bars[d][i] for d in h["dates"]]
                quality=h.setdefault("quality",{})
                quality.setdefault("rejected",0);quality.setdefault("incomplete",0)
                quality["official_dates"]=sorted(used)
                quality["complete_through"]=h["dates"][-1]
                # Preserve source ingestion timestamp; record reconciliation separately.
                quality["twse_reconciled_at"]=stamp()
                path.write_bytes(gzip.compress(json.dumps(h,separators=(",",":"),ensure_ascii=False).encode(),mtime=0))
        except Exception as e:
            print("TWSE history reconcile failed",sym,str(e)[:100])
    doc=load_previous("quotes.json")
    quote_map=doc.get("quotes",{})
    for row in U:
        q=quote_map.get(row["sym"],{})
        if q.get("source")!="TWSE official close": continue
        try:
            h=json.loads(gzip.decompress((DATA/"history"/f"{row['slug']}.json.gz").read_bytes()))
            if q.get("lastDate")==h["dates"][-1]:
                q["spark"]=h["c"][-30:];q["sparkDates"]=h["dates"][-30:]
        except Exception: pass
    if quote_map: save_json("quotes.json",doc)
    print("TWSE history corrected",corrections,"verified missing-day fills",fills)

def recent_twse_reports(today_report):
    reports=[today_report] if today_report else []
    # Request at most five prior dates; stop after two additional sessions.
    d=NOW.astimezone(ZoneInfo("Asia/Taipei")).date()
    for i in range(1,6):
        if len(reports)>=3: break
        day=d-timedelta(days=i)
        if day.weekday()>=5: continue
        try:
            r=official_twse_report(get_json("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date="+day.strftime("%Y%m%d")+"&type=ALLBUT0999&response=json",30))
            if r and r[0]==day.isoformat(): reports.append(r)
        except Exception as e:
            print("TWSE previous report unavailable",day,str(e)[:100])
    if reports: reconcile_twse_history(reports)

def fetch_twse(reconcile=False):
    # Date-specific official report is available earlier than STOCK_DAY_ALL.
    now=NOW.astimezone(ZoneInfo("Asia/Taipei"))
    day=now.strftime("%Y%m%d")
    try:
        parsed=official_twse_report(get_json("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date="+day+"&type=ALLBUT0999&response=json",60))
        if parsed:
            date,rows,index=parsed
            if date!=now.date().isoformat():
                raise ValueError("TWSE response date mismatch")
            try:
                vals=get_json("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL",60)
                val={r.get("Code"):r for r in vals if roc_date(r.get("Date","")) and roc_date(r.get("Date",""))<=date}
            except Exception:
                val={}
            for r in rows:
                v=val.get(r["code"],{})
                vd=roc_date(v.get("Date","")) or None
                if r.get("pe") is None and v:
                    r.update(pe=twse_num(v.get("PEratio")),peDate=vd)
                r.update(pb=twse_num(v.get("PBratio")),yld=twse_num(v.get("DividendYield")),valuationDate=vd)
            save_json("twse.json",dict(updated_at=stamp(),source="TWSE MI_INDEX",date=date,rows=rows))
            print("TWSE final rows",len(rows),"quotes",overlay_twse_quotes(date,rows,index))
            if reconcile: recent_twse_reports(parsed)
            return
    except Exception as e:
        print("TWSE date-specific report unavailable:",e)
    if reconcile: recent_twse_reports(None)
    # Previous official session remains useful during weekends/holidays.
    previous=load_previous("twse.json")
    try:
        data=get_json("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",60)
        date=max(roc_date(r.get("Date","")) for r in data)
        if previous.get("date") and date<=previous["date"]:
            return
        vals=get_json("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL",60)
        val={r.get("Code"):r for r in vals if roc_date(r.get("Date",""))==date}
        rows=[]
        for r in data:
            if roc_date(r.get("Date",""))!=date: continue
            v=val.get(r.get("Code"),{})
            close=twse_num(r.get("ClosingPrice"))
            if close is None: continue
            rows.append(dict(code=r.get("Code"),name=r.get("Name"),close=close,
                chg=twse_num(r.get("Change")),open=twse_num(r.get("OpeningPrice")),
                high=twse_num(r.get("HighestPrice")),low=twse_num(r.get("LowestPrice")),
                vol=twse_num(r.get("TradeVolume")),amount=twse_num(r.get("TradeValue")),
                pe=twse_num(v.get("PEratio")),pb=twse_num(v.get("PBratio")),yld=twse_num(v.get("DividendYield"))))
        if rows:
            save_json("twse.json",dict(updated_at=stamp(),source="TWSE OpenAPI",date=date,rows=rows))
            overlay_twse_quotes(date,rows,None)
    except Exception as e:
        print("TWSE fallback unavailable:",e)

def fetch_news():
    feeds = [("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
             ("BBC Business", "https://feeds.bbci.co.uk/news/business/rss.xml"),
             ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml"),
             ("CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html")]
    items = []
    for src, url in feeds:
        try:
            root = ET.fromstring(get(url, 30))
            for it in root.iter("item"):
                def txt(tag):
                    el = it.find(tag)
                    return (el.text or "").strip() if el is not None and el.text else ""
                items.append(dict(source=src, title=txt("title"), link=txt("link"),
                                  date=txt("pubDate"), desc=re.sub(r"<[^>]+>", "", txt("description"))[:220]))
                if len([x for x in items if x["source"] == src]) >= 15:
                    break
        except Exception as e:
            print("news fail", src, e)
    if items:
        save_json("news.json", dict(updated_at=stamp(), items=items))
    print(f"news items: {len(items)}")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["all", "history", "quotes", "macro", "twse", "news"])
    args = ap.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    save_json("universe.json", dict(updated_at=stamp(), items=U))
    history_ok = None
    if args.mode in ("all", "history"):
        history_ok = fetch_history()
    if args.mode == "quotes":
        fetch_quotes()
    if args.mode in ("all", "macro"):
        fetch_fred(); fetch_cboe(); fetch_curve()
    if args.mode in ("all", "twse", "quotes", "history"):
        fetch_twse(reconcile=args.mode in ("all","history","twse"))
    if args.mode in ("all", "news"):
        fetch_news()
    prev_meta = load_previous("meta.json")
    modes = dict(prev_meta.get("modes") or {})
    modes[args.mode] = stamp()
    if history_ok is None:
        history_ok = prev_meta.get("history_ok")  # never overwrite with null
    save_json("meta.json", dict(updated_at=stamp(), universe=len(U), mode=args.mode,
                                modes=modes, history_ok=history_ok))
    if history_ok is not None and history_ok < len(U) * 0.5:
        sys.exit(2)

if __name__ == "__main__":
    main()
