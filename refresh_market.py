"""Export real Binance candles and Python-calculated returns for the dashboard."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
from urllib.request import urlopen

SYMBOLS = ("BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "ADA", "AVAX", "LINK", "SUI", "LTC", "TRX")
INTERVALS = {"1d": 1000, "4h": 600, "1h": 720, "15m": 384}
ROOT = "https://data-api.binance.vision/api/v3/"
NOW = datetime.now(timezone.utc)
OUT = Path(__file__).resolve().parent

def download(job):
    symbol, interval = job
    url = ROOT + f"klines?symbol={symbol}USDT&interval={interval}&limit={INTERVALS[interval]}"
    with urlopen(url, timeout=30) as response:
        bars = [row for row in json.load(response) if row[6] < NOW.timestamp()*1000]
    assert len(bars) >= 90 and all(a[0] < b[0] for a,b in zip(bars,bars[1:]))
    returns = [None] + [float(b[4])/float(a[4])-1 for a,b in zip(bars,bars[1:])]
    return symbol, interval, dict(bars=bars, returns=returns)

if __name__ == "__main__":
    jobs = [(symbol, interval) for symbol in SYMBOLS for interval in INTERVALS]
    data = {interval: {} for interval in INTERVALS}
    with ThreadPoolExecutor(max_workers=12) as pool:
        for symbol, interval, result in pool.map(download, jobs):
            data[interval][symbol] = result
    raw = json.dumps(dict(at=NOW.isoformat(), source="Binance Spot", series=data), separators=(",", ":")).encode()
    packed = gzip.compress(raw, mtime=0)
    paths = []
    for i, offset in enumerate(range(0, len(packed), 96000)):
        path = f"data/candles-{i:02d}.gz"
        (OUT / path).write_bytes(packed[offset:offset+96000])
        paths.append(path)
    loader = 'window.DASH_READY = (async () => {\n  const paths = ' + json.dumps(paths) + ';\n  const parts = await Promise.all(paths.map(async path => {\n    const response = await fetch(path);\n    if (!response.ok) throw new Error(path);\n    return response.arrayBuffer();\n  }));\n  const json = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));\n  return new Response(json).json();\n})();\n'
    temp = OUT / "dashboard_data.tmp"
    temp.write_text(loader, encoding="utf-8")
    temp.replace(OUT / "dashboard_data.js")
