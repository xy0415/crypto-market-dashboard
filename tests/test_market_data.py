
import unittest
from datetime import datetime, timezone
from scripts import fetch_data as f

def ts(d): return int(datetime.fromisoformat(d).timestamp())
class MarketDataTests(unittest.TestCase):
    def setUp(self):
        self.old_now=f.NOW
        f.NOW=datetime(2026,12,31,5,0,tzinfo=timezone.utc)
        self.meta={"exchangeTimezoneName":"Asia/Taipei","regularMarketTime":ts("2026-12-31T12:59:00+08:00"),
            "regularMarketPrice":110,"regularMarketDayHigh":111,"regularMarketDayLow":103,
            "currentTradingPeriod":{"regular":{"end":ts("2026-12-31T13:30:00+08:00")}}}
    def tearDown(self): f.NOW=self.old_now
    def test_prior_session_not_price_proximity(self):
        q=f.quote_from_bars(self.meta,[("2026-12-30",100),("2026-12-31",105)])
        self.assertEqual(q["prev"],100);self.assertEqual(q["chgPct"],10)
    def test_missing_previous_is_not_zero(self):
        q=f.quote_from_bars(self.meta,[("2026-12-31",105)])
        self.assertIsNone(q["prev"]);self.assertIsNone(q["chgPct"])
    def test_range_does_not_inherit_day(self):
        q=f.quote_from_bars(self.meta,[("2026-12-30",100)],{"dayHigh":200,"dayLow":1,"lastDate":"2026-12-30"})
        self.assertEqual((q["dayHigh"],q["dayLow"]),(111,103))
    def test_official_close_beats_yahoo(self):
        official={"lastDate":"2026-12-31","source":"TWSE official close","time":200}
        self.assertEqual(f.prefer_quote(official,{"lastDate":"2026-12-31","time":300}),official)
        self.assertEqual(f.prefer_quote(official,{"lastDate":"2027-01-02","time":400})["time"],400)
    def test_timezone(self):
        self.assertEqual(f.session_date(ts("2026-12-30T16:10:00+00:00"),self.meta),"2026-12-31")
    def test_bar_validation(self):
        self.assertFalse(f.valid_bar(30.922,31.584,30.847,3.67))
        self.assertFalse(f.valid_bar(0,0,0,78.49))
        self.assertTrue(f.valid_bar(-30,-20,-40,-37.63))
        self.assertFalse(f.valid_bar(None,2,1,1.5))
    def test_incomplete_and_missing_adj(self):
        times=[ts("2026-12-29T09:00:00+08:00"),ts("2026-12-30T09:00:00+08:00"),ts("2026-12-31T09:00:00+08:00")]
        payload={"chart":{"result":[{"meta":self.meta,"timestamp":times,"indicators":{"quote":[{"open":[100,101,105],"high":[101,103,111],"low":[99,100,103],"close":[100,102,110],"volume":[1,2,3]}],"adjclose":[{"adjclose":[100,None,110]}]}}]}}
        q,h=f.parse_chart(payload);self.assertEqual(h["dates"],["2026-12-29"]);self.assertEqual(h["quality"]["rejected"],1); self.assertEqual(h["quality"]["incomplete"],1)
    def test_twse_sign_and_report(self):
        payload={"stat":"OK","date":"20261231","tables":[{"fields":["指數","收盤指數","漲跌(+/-)","漲跌點數"],"data":[["發行量加權股價指數","38,835.27","<p>-</p>","240.64"]]},
            {"fields":["證券代號","證券名稱","收盤價","漲跌(+/-)","漲跌價差","開盤價","最高價","最低價","成交股數","成交金額"],"data":[["0050","ETF","90.90","<p>-</p>","0.60","90.90","91","90","100","9000"]]}]}
        day,rows,index=f.official_twse_report(payload);self.assertEqual(day,"2026-12-31");self.assertAlmostEqual(rows[0]["close"]-rows[0]["chg"],91.5);self.assertEqual(index["close"],38835.27)
        self.assertIsNone(f.signed_twse("X",5))
    def test_late_session_not_current(self):
        self.meta["regularMarketTime"]=ts("2026-12-30T13:30:00+08:00")
        q=f.quote_from_bars(self.meta,[("2026-12-29",90),("2026-12-30",100),("2026-12-31",110)])
        self.assertEqual(q["lastDate"],"2026-12-30");self.assertEqual(q["prev"],90)
if __name__=="__main__":unittest.main()
