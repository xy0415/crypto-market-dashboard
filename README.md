# CRYPTO MARKET DASHBOARD

公開頁面使用 GitHub Pages。歷史行情由 refresh_market.py 從 Binance Spot 抓取並剔除未收盤 K 線，計算逐根報酬後輸出 dashboard_data.js 和壓縮資料。可用 python -m http.server 本機預覽。快照不會自動增加，更新時執行 Python 程式並部署新版資料。

- 12 組 USDT 交易對，日線、4 小時、1 小時、15 分鐘。
- 報酬以 Python 計算的收盤價變動連乘。近 30 根波動率按 365 日與週期換算成年化值。日線以 UTC 切日。
- CoinMarketCap 與 Equation News 由既有行情 API 提供，金鑰保留在後端。若方程式新聞讀取失敗，使用標示時間的真實快照。
- 委託簿由 Binance 公開行情提供，BTC 快照另標示時間。
- 圖表使用 TradingView Lightweight Charts，新聞繁簡轉換使用 OpenCC。
