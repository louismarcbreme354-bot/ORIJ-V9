const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: JSON_HEADERS
  });
}

const TF = {
  "1m": { otc: "1m", twelve: "1min", seconds: 60 },
  "5m": { otc: "5m", twelve: "5min", seconds: 300 },
  "15m": { otc: "15m", twelve: "15min", seconds: 900 }
};

async function getJSON(url, headers = {}) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(15000)
  });

  const data = await response.json().catch(() => ({}));

  if (
    !response.ok ||
    data.status === "error" ||
    data.ok === false ||
    data.code
  ) {
    throw new Error(
      data.message || data.error || `HTTP ${response.status}`
    );
  }

  return data;
}

function validCandle(c) {
  return (
    Number.isFinite(c.time) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    c.high >= c.low
  );
}

function parseForexTime(value) {
  if (typeof value === "number") return value;

  let text = String(value);

  if (!/[zZ]|[+-]\d\d:\d\d$/.test(text)) {
    text += "Z";
  }

  return Math.floor(Date.parse(text) / 1000);
}

async function getOTCSymbols(env) {
  if (!env.OTCFEED_API_KEY) {
    throw new Error("OTCFEED_API_KEY manke");
  }

  const data = await getJSON(
    "https://otcfeed.com/v1/symbols",
    {
      Authorization: `Bearer ${env.OTCFEED_API_KEY}`
    }
  );

  return (data.symbols || [])
    .filter(s =>
      s.symbol &&
      s.symbol.startsWith("po.") &&
      s.symbol.toLowerCase().includes("_otc")
    )
    .map(s => ({
      symbol: s.symbol,
      name: s.name || s.symbol,
      market: "otc",
      status: s.status || "UNKNOWN",
      payout: s.payout?.value ?? null,
      live: s.live === true
    }));
}

async function getForexSymbols(env) {
  if (!env.TWELVE_DATA_API_KEY) {
    throw new Error("TWELVE_DATA_API_KEY manke");
  }

  const url = new URL(
    "https://api.twelvedata.com/forex_pairs"
  );

  url.searchParams.set("apikey", env.TWELVE_DATA_API_KEY);

  const data = await getJSON(url);

  if (!Array.isArray(data.data)) {
    throw new Error(data.message || "Lis Forex pa disponib");
  }

  return data.data.map(s => ({
    symbol: s.symbol,
    name: s.symbol,
    market: "forex",
    status: "AVAILABLE",
    payout: null,
    live: true
  }));
}

/* =========================
   OTC + FOREX CANDLES
========================= */

async function loadCandles(env, market, symbol, timeframe) {
  const setting = TF[timeframe];

  if (!setting) {
    throw new Error("Timeframe pa valab");
  }

  if (market === "otc") {
    if (!env.OTCFEED_API_KEY) {
      throw new Error("Kle OTCFeed manke");
    }

    const url = new URL(
      "https://otcfeed.com/v1/candles"
    );

    url.searchParams.set("symbol", symbol);
    url.searchParams.set("tf", setting.otc);
    url.searchParams.set("limit", "150");

    const data = await getJSON(url, {
      Authorization: `Bearer ${env.OTCFEED_API_KEY}`
    });

    const candles = (data.candles || [])
      .map(c => ({
        time: Number(c.time),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        complete:
          c.complete !== false &&
          c.complete !== 0 &&
          c.complete !== "false"
      }))
      .filter(validCandle)
      .sort((a, b) => a.time - b.time);

    return {
      candles,
      payout: data.payout?.value ?? null,
      source: "OTCFeed"
    };
  }

  if (market === "forex") {
    if (!env.TWELVE_DATA_API_KEY) {
      throw new Error("Kle Twelve Data manke");
    }

    const url = new URL(
      "https://api.twelvedata.com/time_series"
    );

    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", setting.twelve);
    url.searchParams.set("outputsize", "150");
    url.searchParams.set("timezone", "UTC");
    url.searchParams.set("apikey", env.TWELVE_DATA_API_KEY);

    const data = await getJSON(url);

    if (!Array.isArray(data.values)) {
      throw new Error(
        data.message || "Done Forex pa disponib"
      );
    }

    const now = Math.floor(Date.now() / 1000);

    const candles = data.values
      .map(c => ({
        time: parseForexTime(c.datetime),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        complete: true
      }))
      .filter(validCandle)
      .filter(c =>
        c.time + setting.seconds <= now
      )
      .sort((a, b) => a.time - b.time);

    return {
      candles,
      payout: null,
      source: "Twelve Data"
    };
  }

  throw new Error("Mache pa rekonèt");
}

/* =========================
   CURRENT FOREX PRICE
========================= */

async function getForexPrice(env, symbol) {
  if (!env.TWELVE_DATA_API_KEY) {
    throw new Error("Kle Twelve Data manke");
  }

  const url = new URL(
    "https://api.twelvedata.com/price"
  );

  url.searchParams.set("symbol", symbol);
  url.searchParams.set("apikey", env.TWELVE_DATA_API_KEY);

  const data = await getJSON(url);

  const price = Number(data.price);

  if (!Number.isFinite(price)) {
    throw new Error(
      data.message || "Pri aktyèl Forex pa disponib"
    );
  }

  return {
    price,
    source: "Twelve Data Price",
    time: Date.now()
  };
}

/* =========================
   TECHNICAL INDICATORS
========================= */

function ema(values, period) {
  if (values.length < period) return null;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    result =
      (values[i] - result) * multiplier + result;
  }

  return result;
}

/* Wilder RSI 14 */

function rsi(values, period = 14) {
  if (values.length <= period) return null;

  let gain = 0;
  let loss = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gain += change;
    else loss += Math.abs(change);
  }

  let avgGain = gain / period;
  let avgLoss = loss / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    const currentGain = Math.max(change, 0);
    const currentLoss = Math.max(-change, 0);

    avgGain =
      (avgGain * (period - 1) + currentGain) / period;

    avgLoss =
      (avgLoss * (period - 1) + currentLoss) / period;
  }

  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;

  const rs = avgGain / avgLoss;

  return 100 - 100 / (1 + rs);
}

/* Average True Range */

function atr(candles, period = 14) {
  if (candles.length < period + 1) return null;

  const ranges = [];

  for (
    let i = candles.length - period;
    i < candles.length;
    i++
  ) {
    const current = candles[i];
    const previous = candles[i - 1];

    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    );

    ranges.push(tr);
  }

  return ranges.reduce((a, b) => a + b, 0) / ranges.length;
}

/* =========================
   MARKET ANALYSIS
========================= */

function analyzeCandles(candles) {
  const completed = candles
    .filter(c => c.complete === true)
    .filter(validCandle)
    .sort((a, b) => a.time - b.time);

  if (completed.length < 40) {
    return {
      direction: "WAIT",
      reason: "Pa gen ase bouji fèmen"
    };
  }

  const closes = completed.map(c => c.close);

  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const strength = rsi(closes, 14);
  const averageRange = atr(completed, 14);

  if (
    fast === null ||
    slow === null ||
    strength === null ||
    averageRange === null
  ) {
    return {
      direction: "WAIT",
      reason: "Endikatè yo pa disponib"
    };
  }

  const last = completed[completed.length - 1];
  const previous = completed[completed.length - 2];

  let score = 0;

  if (fast > slow) score++;
  if (fast < slow) score--;

  if (last.close > fast) score++;
  if (last.close < fast) score--;

  if (strength >= 50 && strength < 70) score++;
  if (strength < 50 && strength > 30) score--;

  if (last.close > previous.close) score++;
  if (last.close < previous.close) score--;

  let direction = "WAIT";

  if (score >= 2) direction = "BUY";
  if (score <= -2) direction = "SELL";

  let sl = null;
  let tp = null;

  if (direction === "BUY") {
    sl = last.close - averageRange * 1.5;
    tp = last.close + averageRange * 2;
  }

  if (direction === "SELL") {
    sl = last.close + averageRange * 1.5;
    tp = last.close - averageRange * 2;
  }

  return {
    direction,
    price: last.close,
    rsi: Number(strength.toFixed(2)),
    ema12: Number(fast.toFixed(6)),
    ema26: Number(slow.toFixed(6)),
    score,
    sl,
    tp,
    candleTime: last.time
  };
}

/* =========================
   APPLICATION PAGE
========================= */

function page() {
return `<!DOCTYPE html>
<html lang="ht">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ORIJ TRADING AI PRO</title>

<style>
*{box-sizing:border-box}

body{
 margin:0;
 background:#071426;
 color:white;
 font-family:Arial,sans-serif;
 padding:15px
}

.card{
 background:#10243d;
 border:1px solid #23486b;
 border-radius:14px;
 padding:15px;
 margin-bottom:13px
}

h1{
 text-align:center;
 color:#39b8ff;
 font-size:25px
}

.sub{
 text-align:center;
 color:#a8c6df;
 font-size:12px
}

label{
 display:block;
 margin:12px 0 6px;
 color:#b7d5ed
}

select,button{
 width:100%;
 padding:13px;
 border-radius:9px;
 border:1px solid #315675;
 background:#071a2e;
 color:white;
 font-size:15px
}

button{
 background:#087ac2;
 border:0;
 font-weight:bold;
 margin-top:12px
}

button:disabled{opacity:.5}

.row{
 display:grid;
 grid-template-columns:1fr 1fr 1fr;
 gap:8px
}

.tf{background:#193a58}
.active{background:#087ac2}

.signal{
 text-align:center;
 font-size:30px;
 font-weight:bold;
 padding:18px;
 border-radius:10px;
 background:#071a2e
}

.buy{color:#20e69a}
.sell{color:#ff6262}
.wait{color:#ffd45c}

.value{
 font-size:20px;
 color:#43bdff
}

.small{
 font-size:12px;
 color:#a8c6df
}

.line{
 display:flex;
 justify-content:space-between;
 padding:9px 0;
 border-bottom:1px solid #29435b
}

.status{color:#39df9c}
.error{color:#ff7373}

input{accent-color:#08a8ff}
</style>
</head>

<body>

<h1>ORIJ TRADING AI PRO</h1>

<div class="sub">PROFESSIONAL SIGNAL SYSTEM</div>
<div class="sub">FOREX + POCKET OPTION OTC</div>

<div class="card">

 <div class="line">
  <span>Sous done</span>
  <span id="connection" class="status">Tcheke...</span>
 </div>

 <label>Mache</label>

 <select id="market">
  <option value="otc">POCKET OPTION OTC</option>
  <option value="forex">FOREX</option>
 </select>

 <label>Chwazi pè</label>

 <select id="pair">
  <option>Chaje pè yo...</option>
 </select>

 <label>Timeframe</label>

 <div class="row">
  <button class="tf active" data-tf="1m">M1</button>
  <button class="tf" data-tf="5m">M5</button>
  <button class="tf" data-tf="15m">M15</button>
 </div>

 <div class="line">
  <span>Tan ki rete</span>
  <span id="timer" class="value">--:--</span>
 </div>

 <button id="analyze">ANALYZE MARKET</button>

 <label>
  <input type="checkbox" id="auto" checked>
  Analiz otomatik
 </label>

</div>

<div class="card">

 <div class="small">SIYAL ANALIZ</div>

 <div id="signal" class="signal wait">WAIT</div>

 <div class="line">
  <span>Konfimasyon</span>
  <span id="confirm">0/3</span>
 </div>

 <div class="line">
  <span>Antre M1</span>
  <span id="m1">WAIT</span>
 </div>

 <div class="line">
  <span>Antre M5</span>
  <span id="m5">WAIT</span>
 </div>

 <div class="line">
  <span>Antre M15</span>
  <span id="m15">WAIT</span>
 </div>

</div>

<div class="card">

 <div class="line">
  <span>Pri aktyèl / dènye pri</span>
  <b id="price">--</b>
 </div>

 <div class="line">
  <span>Stop Loss</span>
  <b id="sl">--</b>
 </div>

 <div class="line">
  <span>Take Profit</span>
  <b id="tp">--</b>
 </div>

 <div class="line">
  <span>RSI Wilder 14</span>
  <b id="rsi">--</b>
 </div>

 <div class="line">
  <span>Payout</span>
  <b id="payout">--</b>
 </div>

 <div class="line">
  <span>Done</span>
  <b id="source">--</b>
 </div>

</div>

<div class="card">
 <div id="message" class="small">Sistèm pare.</div>
</div>

<script>

const $ = id => document.getElementById(id);

let timeframe = "1m";
let busy = false;

let symbolCache = {};
let candleCache = {};

let lastAutoPeriod = "";

const seconds = {
 "1m":60,
 "5m":300,
 "15m":900
};

function periodKey(tf) {
 return String(
   Math.floor(Date.now()/1000/seconds[tf])
 );
}

function updateTimer() {
 const size = seconds[timeframe];

 const now = Math.floor(Date.now()/1000);

 const currentPeriod = Math.floor(now/size);

 const remaining = size-(now%size);

 const m = Math.floor(remaining/60);
 const s = remaining%60;

 $("timer").textContent =
   String(m).padStart(2,"0")+":"+
   String(s).padStart(2,"0");

 const key = String(currentPeriod);

 if (
   $("auto").checked &&
   lastAutoPeriod !== "" &&
   lastAutoPeriod !== key
 ) {
   lastAutoPeriod = key;

   setTimeout(() => {
     analyze();
   },1500);
 }

 if (lastAutoPeriod === "") {
   lastAutoPeriod = key;
 }
}

async function api(path) {
 const response = await fetch(path,{
   cache:"no-store"
 });

 const data = await response.json();

 if (!response.ok || data.ok === false) {
   throw new Error(
     data.error || data.message || "Erè API"
   );
 }

 return data;
}

/* LOAD PAIRS */

async function loadSymbols() {
 $("connection").textContent = "Koneksyon...";
 $("message").textContent = "Chajman pè yo...";

 $("message").className = "small";

 const market = $("market").value;

 try {
   let data = symbolCache[market];

   if (!data || Date.now()-data.time > 300000) {
     data = await api("/symbols?market="+market);

     symbolCache[market] = {
       time:Date.now(),
       symbols:data.symbols
     };
   }

   const list = data.symbols || [];

   $("pair").innerHTML = "";

   if (!list.length) {
     throw new Error("Pa gen pè ki disponib");
   }

   list.forEach(item => {
     const option = document.createElement("option");

     option.value = item.symbol;

     option.textContent =
       item.name +
       (item.payout != null
         ? " • "+item.payout+"%"
         : "");

     $("pair").appendChild(option);
   });

   candleCache = {};

   $("connection").textContent =
     market.toUpperCase()+" CONNECTED";

   $("message").textContent =
     list.length+" pè disponib. Chwazi yon pè.";

 } catch(e) {
   $("connection").textContent = "DONE PA DISPONIB";
   $("message").textContent = e.message;
   $("message").className = "error";
 }
}

/* SIGNAL DISPLAY */

function setSignal(id,value) {
 $(id).textContent = value || "WAIT";

 $(id).className =
   value === "BUY" ? "buy" :
   value === "SELL" ? "sell" : "wait";
}

/* LOAD CANDLES */

async function getAnalysis(tf,market,symbol) {
 const key = market+"|"+symbol+"|"+tf;

 const period = periodKey(tf);

 const cacheTime = market === "forex" ? 5000 : 5000;

 if (
   candleCache[key] &&
   candleCache[key].period === period &&
   Date.now()-candleCache[key].time < cacheTime
 ) {
   return candleCache[key].result;
 }

 const url =
   "/candles?market="+encodeURIComponent(market)+
   "&symbol="+encodeURIComponent(symbol)+
   "&tf="+tf+"&limit=150";

 const data = await api(url);

 const result = {
   candles:data.candles,
   payout:data.payout,
   source:data.source
 };

 candleCache[key] = {
   period,
   time:Date.now(),
   result
 };

 return result;
}

/* LIVE PRICE */

async function getCurrentPrice(market,symbol) {
 if (market !== "forex") return null;

 const data = await api(
   "/price?symbol="+encodeURIComponent(symbol)
 );

 return data.price;
}

/* MAIN ANALYSIS */

async function analyze() {
 if (busy) return;

 const symbol = $("pair").value;
 const market = $("market").value;

 if (!symbol) {
   $("message").textContent = "Chwazi yon pè anvan.";
   return;
 }

 busy = true;

 $("analyze").disabled = true;
 $("message").textContent = "Analiz ap fèt...";
 $("message").className = "small";

 try {
   const frames = ["1m","5m","15m"];

   const results = await Promise.all(
     frames.map(tf =>
       getAnalysis(tf,market,symbol)
     )
   );

   const analyses = results.map(r =>
     analyzeData(r.candles)
   );

   setSignal("m1",analyses[0].direction);
   setSignal("m5",analyses[1].direction);
   setSignal("m15",analyses[2].direction);

   const selectedIndex = frames.indexOf(timeframe);

   const main = analyses[selectedIndex];

   const buys = analyses.filter(a =>
     a.direction === "BUY"
   ).length;

   const sells = analyses.filter(a =>
     a.direction === "SELL"
   ).length;

   let finalSignal = "WAIT";

   if (
     buys >= 2 &&
     main.direction === "BUY"
   ) {
     finalSignal = "BUY";
   }

   if (
     sells >= 2 &&
     main.direction === "SELL"
   ) {
     finalSignal = "SELL";
   }

   setSignal("signal",finalSignal);

   $("confirm").textContent =
     Math.max(buys,sells)+"/3";

   /* PRICE */

   let displayedPrice = main.price;

   if (market === "forex") {
     try {
       const livePrice = await getCurrentPrice(
         market,
         symbol
       );

       if (livePrice !== null) {
         displayedPrice = livePrice;
       }
     } catch(e) {
       $("message").textContent =
         "Pri aktyèl pa disponib. Analiz la sèvi ak dènye bouji fèmen.";
     }
   }

   $("price").textContent =
     displayedPrice != null
       ? Number(displayedPrice).toFixed(6)
       : "--";

   $("sl").textContent =
     finalSignal !== "WAIT" && main.sl != null
       ? main.sl.toFixed(6)
       : "--";

   $("tp").textContent =
     finalSignal !== "WAIT" && main.tp != null
       ? main.tp.toFixed(6)
       : "--";

   $("rsi").textContent =
     main.rsi != null
       ? main.rsi
       : "--";

   $("payout").textContent =
     results[0].payout != null
       ? results[0].payout+"%"
       : "N/A";

   $("source").textContent =
     results[0].source;

   $("message").className = "small";

   if (finalSignal === "WAIT") {
     $("message").textContent =
       "WAIT: Konfimasyon yo pa ase. Pa gen antre konfime.";
   } else {
     $("message").textContent =
       "SIYAL "+finalSignal+
       " • Analiz teknik konfime. Pa gen garanti pwofi.";
   }

 } catch(e) {
   setSignal("signal","WAIT");

   $("confirm").textContent = "Done pa ase";

   $("sl").textContent = "--";
   $("tp").textContent = "--";

   $("message").textContent = e.message;
   $("message").className = "error";

 } finally {
   busy = false;
   $("analyze").disabled = false;
 }
}

/* CLIENT ANALYSIS */

function analyzeData(candles) {
 const completed = candles
   .filter(c => c.complete === true)
   .sort((a,b) => a.time-b.time);

 if (completed.length < 40) {
   return {
     direction:"WAIT",
     reason:"Pa gen ase bouji fèmen"
   };
 }

 const close = completed.map(c =>
   Number(c.close)
 );

 function emaLocal(values,period) {
   const k = 2/(period+1);

   let e = values
     .slice(0,period)
     .reduce((a,b)=>a+b,0)/period;

   for(let i=period;i<values.length;i++) {
     e = values[i]*k + e*(1-k);
   }

   return e;
 }

 /* WILDER RSI 14 */

 function rsiLocal(values,period=14) {
   if(values.length<=period) return null;

   let gain=0;
   let loss=0;

   for(let i=1;i<=period;i++) {
     const d=values[i]-values[i-1];

     if(d>0) gain+=d;
     else loss+=Math.abs(d);
   }

   let avgGain=gain/period;
   let avgLoss=loss/period;

   for(let i=period+1;i<values.length;i++) {
     const d=values[i]-values[i-1];

     const g=Math.max(d,0);
     const l=Math.max(-d,0);

     avgGain =
       (avgGain*(period-1)+g)/period;

     a
