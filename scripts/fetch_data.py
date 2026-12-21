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
import argparse, csv, gzip, io, json, re, sys, time, urllib.request, urllib.parse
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
    ("GDP","名目 GDP","十億美元"),("GDPC1","實質 GDP","十億美元"),("INDPRO","工業生產指數","指數"),
    ("RSAFS","零售銷售","百萬美元"),("ICSA","初領失業金人數","人"),("UMCSENT","密大消費者信心","指數"),
    ("HOUST","房屋開工","千戶"),("MORTGAGE30US","30年房貸利率","%"),("WALCL","Fed 資產負債表","百萬美元"),
    ("RRPONTSYD","隔夜逆回購","十億美元"),("NFCI","芝加哥金融情勢指數","指數"),
    ("STLFSI4","聖路易金融壓力指數","指數"),("VIXCLS","VIX 收盤(FRED)","指數"),
    ("DTWEXBGS","美元廣義指數","指數"),("DEXTAUS","美元/台幣(FRED)","TWD"),
    ("DCOILWTICO","WTI 原油現貨","USD"),("DGS1","1年公債殖利率","%"),("DGS7","7年公債殖利率","%"),
    ("DGS20","20年公債殖利率","%"),("BAMLC0A4CBBB","BBB 公司債利差","%"),
    ("PSAVERT","個人儲蓄率","%"),("DSPIC96","實質可支配所得","十億美元"),
    ("TCU","產能利用率","%"),("CPALTT01USM657N","CPI 年增率(OECD)","%"),
]
CBOE = ["VIX","VIX9D","VIX3M","VVIX","SKEW","OVX","GVZ","VXN","SPX"]

# ---------------------------------------------------------------- helpers
def get(url, timeout=30, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def get_json(url, timeout=30):
    return json.loads(get(url, timeout))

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

def parse_chart(payload):
    res = payload["chart"]["result"][0]
    meta, ts = res["meta"], res.get("timestamp") or []
    q = res["indicators"]["quote"][0]
    adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose")
    off = meta.get("gmtoffset", 0)
    dates, o, h, l, c, v, a = [], [], [], [], [], [], []
    last_adj = None
    for i, t in enumerate(ts):
        close = q["close"][i]
        if close is None:
            continue
        date = datetime.fromtimestamp(t + off, timezone.utc).strftime("%Y-%m-%d")
        # Missing adjclose: forward-fill the previous adjusted value
        # (never substitute the unadjusted close); leading gaps stay None
        # and the frontend/backtest trims them.
        if adj and adj[i] is not None:
            last_adj = r4(adj[i])
        row = (r4(q["open"][i]), r4(q["high"][i]), r4(q["low"][i]),
               r4(close), q["volume"][i], last_adj)
        if dates and dates[-1] == date:
            # duplicate date: keep the last bar
            o[-1], h[-1], l[-1], c[-1], v[-1], a[-1] = row
        else:
            dates.append(date)
            o.append(row[0]); h.append(row[1]); l.append(row[2])
            c.append(row[3]); v.append(row[4]); a.append(row[5])
    quote = dict(
        price=r4(meta.get("regularMarketPrice") or (c[-1] if c else None)),
        prev=r4(c[-2] if len(c) > 1 else None),
        dayHigh=r4(meta.get("regularMarketDayHigh")), dayLow=r4(meta.get("regularMarketDayLow")),
        vol=meta.get("regularMarketVolume"), hi52=r4(meta.get("fiftyTwoWeekHigh")),
        lo52=r4(meta.get("fiftyTwoWeekLow")), time=meta.get("regularMarketTime"),
        lastDate=dates[-1] if dates else None, spark=c[-30:],
    )
    if quote["price"] is not None and quote["prev"]:
        quote["chg"] = r4(quote["price"] - quote["prev"])
        quote["chgPct"] = r4((quote["price"] / quote["prev"] - 1) * 100)
    hist = dict(dates=dates, o=o, h=h, l=l, c=c, adj=a, v=v)
    return quote, hist

def fetch_history():
    (DATA / "history").mkdir(parents=True, exist_ok=True)
    quotes, ok, fail = {}, 0, []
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
                quotes[sym] = quote; ok += 1
            else:
                fail.append((sym, err))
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
                closes = [x for x in resp["indicators"]["quote"][0]["close"] if x is not None]
                price = meta.get("regularMarketPrice") or (closes[-1] if closes else None)
                # chartPreviousClose is the close BEFORE the spark window,
                # not yesterday; derive prev from the daily closes instead.
                if len(closes) > 1 and price and abs(closes[-1] / price - 1) < 0.02:
                    prev = closes[-2]  # last bar is today -> prev is yesterday
                elif closes:
                    prev = closes[-1]  # market closed, last bar is prev close
                else:
                    prev = meta.get("chartPreviousClose")
                cur = quotes.get(item["symbol"], {})
                cur.update(price=r4(price), prev=r4(prev), time=meta.get("regularMarketTime"),
                           spark=[r4(x) for x in closes[-30:]])
                if price is not None:
                    # keep day range consistent with the refreshed price
                    highs = [x for x in (cur.get("dayHigh"),
                                         meta.get("regularMarketDayHigh"), price) if x]
                    lows = [x for x in (cur.get("dayLow"),
                                        meta.get("regularMarketDayLow"), price) if x]
                    cur["dayHigh"] = r4(max(highs)); cur["dayLow"] = r4(min(lows))
                    updated.add(item["symbol"])
                if price and prev:
                    cur["chg"] = r4(price - prev)
                    cur["chgPct"] = r4((price / prev - 1) * 100)
                quotes[item["symbol"]] = cur
            except Exception:
                continue
        time.sleep(0.4)
    fresh = len(updated)  # only symbols refreshed this run count
    if fresh < len(U) * 0.5:
        print(f"ERROR: spark quotes mostly failed ({fresh} updated); "
              "keeping previous file and its timestamp")
        return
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
        series[sid] = previous[sid]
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

def fetch_twse():
    out = dict(updated_at=stamp(), source="TWSE OpenAPI", date=None, rows=[])
    try:
        day = get_json("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", 60)
        val = {}
        try:
            for r in get_json("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", 60):
                val[r.get("Code")] = r
        except Exception as e:
            print("twse valuation fail", e)
        rows = []
        for r in day:
            def num(x):
                try: return float(str(x).replace(",", ""))
                except Exception: return None
            v = val.get(r.get("Code"), {})
            rows.append(dict(code=r.get("Code"), name=r.get("Name"), close=num(r.get("ClosingPrice")),
                             chg=num(r.get("Change")), open=num(r.get("OpeningPrice")),
                             high=num(r.get("HighestPrice")), low=num(r.get("LowestPrice")),
                             vol=num(r.get("TradeVolume")), amount=num(r.get("TradeValue")),
                             pe=num(v.get("PEratio")), pb=num(v.get("PBratio")),
                             yld=num(v.get("DividendYield"))))
            out["date"] = roc_date(r.get("Date", ""))
        out["rows"] = [r for r in rows if r["close"] is not None]
    except Exception as e:
        print("twse fail", e)
    if out["rows"]:
        save_json("twse.json", out)
    print(f"twse rows: {len(out['rows'])} date={out['date']}")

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
    if args.mode in ("all", "twse"):
        fetch_twse()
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
