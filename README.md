# AI 金融儀表板 · AI Finance Dashboard

股市、加密貨幣、債券、期貨、外匯、總經指標與深度回測整合儀表板。
公開頁面：https://xy0415.github.io/crypto-market-dashboard/

## 分類

- **總覽**：跨資產 KPI、AI 規則式市場解讀、分類入口、漲跌排行、指數熱力圖、殖利率曲線、新聞
- **股市**：台股精選 + 全市場排行（TWSE 盤後，含 PE/PB/殖利率）、美股、全球指數、ETF
- **加密貨幣**：Binance 現貨查詢快照與 K 線、五檔委託簿、CoinGecko 市值排行與類別 treemap、Hyperliquid 資金費率/OI、Binance 合約指標、Deribit DVOL、DefiLlama TVL/穩定幣、mempool 鏈上
- **債券與利率**：美國公債殖利率曲線多日期疊加、信用利差、實質殖利率、債券 ETF、聯邦債務
- **期貨與商品**：股指/能源/金屬/農產品/畜產期貨、CFTC COT 持倉報告
- **外匯**：22 個貨幣對、貨幣強弱、ECB 交叉匯率矩陣、美元/台幣長期走勢
- **總經指標**：FRED 通膨、就業、利率、M2、GDP、金融情勢等 40+ 條 series
- **情緒與新聞**：CBOE VIX 家族與期限結構、加密恐懼貪婪、Polymarket 預測市場、RSS 財經新聞
- **深度回測**：單一資產 8 種策略 + 投資組合（等權/動量輪動/逆波動），含成本、隔日執行、完整績效風險指標、月報酬熱力圖、滾動夏普、參數敏感度掃描

## 資料架構

免費公開來源、免 API Key，全部實測驗證（2026-12-18）：

- **瀏覽器即時直抓**（有 CORS）：Binance、Hyperliquid、CoinGecko、DefiLlama、Alternative.me、Deribit、mempool.space、Frankfurter、CFTC、Polymarket、Treasury FiscalData
- **GitHub Actions 定時抓取**（無 CORS，`scripts/fetch_data.py`，純標準函式庫）：
  - Yahoo Finance：台股/美股/ETF/指數/期貨/外匯/殖利率報價與還原權息歷史日線（300+ 標的）
  - FRED、CBOE、US Treasury 殖利率曲線、TWSE OpenAPI、RSS 新聞
  - 每小時嘗試更新報價快照與新聞；台北 13:43、14:43 額外盤後更新；每日 06:40 更新歷史與總經（排程可能延遲）
- 每個區塊標示來源與資料時間，區分即時/延遲/快照；抓不到就顯示錯誤，不用假資料。

## 本機預覽

```bash
python3 scripts/fetch_data.py all   # 抓初始資料（約數分鐘）
python3 -m http.server 8000
# 開 http://localhost:8000
```

圖表：ECharts、TradingView Lightweight Charts（皆 Apache-2.0，CDN 載入）。
設計概念參考 OpenBB、shadcn-admin、Grafana、QuantStats（僅借鑑概念，未複製程式碼）。

研究與教學用途，非投資建議。


## 資料品質與回測（2026-12-31）
- 報價依交易所時區與交易日比對前收；台股正式收盤優先採 TWSE MI_INDEX。估值若非同日，標明日期。免費 Actions 排程可能延遲，因此檔案更新時間與每個標的報價時間分開。
- 歷史日線僅採已完成且通過 OHLC 檢查的紀錄；缺失的調整收盤價不向前填補，異常或重複列隔離並揭露數量。TWSE 近日 OHLC/量可核對修正；缺日線僅在相鄰權息基礎及官方參考價均支持時補回，其他缺口保留警示。
- 回測以先前收盤產生訊號、下一個可用交易日開盤成交。舊倉承擔隔夜變動、按開盤部位變動收取成本。初始進場同樣收費，未平倉不列入勝率。基準使用同樣成本，組合要求一致幣別與交易日曆。
- 期貨連續合約與殖利率不直接當作投資報酬，仍保留行情及走勢。借券、融資、換月、匯兌、稅費、滑價等未建模，回測不代表可實現收益。
- 歷史資料來源可能延遲、漏值或具有結算時間差；剔除異常不是證明每列的經濟意義或報價都經獨立認證。

回歸測試（自動更新前及發布資料前執行）：
```sh
python3 -B -m unittest discover -s tests -p "test_*.py"
node --test tests/*.test.cjs
```
