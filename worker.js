const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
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

  if (!response.ok || data.status === "error" || data.ok === false) {
    throw new Error(
      data.message || data.error || data.code ||
      `HTTP ${response.status}`
    );
  }

  return data;
}

async function getOTCSymbols(env) {
  if (!env.OTCFEED_API_KEY) {
    throw new Error("OTCFEED_API_KEY manke");
  }

  const data = await getJSON(
    "https://otcfeed.com/v1/symbols",
    { Authorization: `Bearer ${env.OTCFEED_API_KEY}` }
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

  const url = new URL("https://api.twelvedata.com/forex_pairs");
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

async function getCandles(url, headers = {}) {
  const data = await getJSON(url, headers);

  if (!Array.isArray(data.candles) && !Array.isArray(data.values)) {
    throw new Error(data.message || data.error || "Pa gen chandèl");
  }

  const candles = data.candles || data.values;

  return candles.map(c => ({
    time: Number(c.time || c.datetime),
    open: Number(c.open),
    high: Number(c.high),
    low: Number(c.low),
    close: Number(c.close),
    complete: c.complete !== false
  })).filter(c =>
    Number.isFinite(c.time) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close)
  );
}

async function loadCandles(env, market, symbol, timeframe) {
  const setting = TF[timeframe];

  if (!setting) throw new Error("Timeframe pa valab");

  if (market === "otc") {
    if (!env.OTCFEED_API_KEY) {
      throw new Error("Kle OTCFeed manke");
    }

    const url = new URL("https://otcfeed.com/v1/candles");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("tf", setting.otc);
    url.searchParams.set("limit", "150");

    const data = await getJSON(url, {
      Authorization: `Bearer ${env.OTCFEED_API_KEY}`
    });

    return {
      candles: (data.candles || []).map(c => ({
        time: Number(c.time),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        complete: c.complete !== false
      })),
      payout: data.payout?.value ?? null,
      source: "OTCFeed"
    };
  }

  if (market === "forex") {
    if (!env.TWELVE_DATA_API_KEY) {
      throw new Error("Kle Twelve Data manke");
    }

    const url = new URL("https://api.twelvedata.com/time_series");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", setting.twelve);
    url.searchParams.set("outputsize", "150");
    url.searchParams.set("apikey", env.TWELVE_DATA_API_KEY);

    const data = await getJSON(url);

    if (!data.values) {
      throw new Error(data.message || "Done Forex pa disponib");
    }

    return {
      candles: data.values.map(c => ({
        time: Math.floor(new Date(c.datetime).getTime() / 1000),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        complete: true
      })).reverse(),
      payout: null,
      source: "Twelve Data"
    };
  }

  throw new Error("Mache pa rekonèt");
}

function ema(values, period) {
  if (values.length < period) return null;

  const multiplier = 2 / (period + 1);
  let result = values.slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    result = (values[i] - result) * multiplier + result;
  }

  return result;
}

function rsi(values, period = 14) {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = values.length - period; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  if (losses === 0) return 100;

  const rs = gains / losses;
  return 100 - (100 / (1 + rs));
}

function analyzeCandles(candles) {
  const completed = candles.filter(c => c.complete);

  if (completed.length < 40) {
    return {
      direction: "WAIT",
      reason: "Pa gen ase chandèl konplè"
    };
  }

  const closes = completed.map(c => c.close);

  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const strength = rsi(closes);

  const last = completed[completed.length - 1];
  const previous = completed[completed.length - 2];

  if (fast === null || slow === null || strength === null) {
    return {
      direction: "WAIT",
      reason: "Done endikatè yo pa ase"
    };
  }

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

  const ranges = completed.slice(-14).map(c =>
    c.high - c.low
  );

  const atr = ranges.reduce((a, b) => a + b, 0) / ranges.length;

  let sl = null;
  let tp = null;

  if (direction === "BUY") {
    sl = last.close - atr * 1.5;
    tp = last.close + atr * 2;
  }

  if (direction === "SELL") {
    sl = last.close + atr * 1.5;
    tp = last.close - atr * 2;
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
 margin:0;background:#071426;color:white;
 font-family:Arial,sans-serif;padding:15px
}
.card{
 background:#10243d;border:1px solid #23486b;
 border-radius:14px;padding:15px;margin-bottom:13px
}
h1{text-align:center;color:#39b8ff;font-size:25px}
.sub{text-align:center;color:#a8c6df;font-size:12px}
label{display:block;margin:12px 0 6px;color:#b7d5ed}
select,button{
 width:100%;padding:13px;border-radius:9px;
 border:1px solid #315675;background:#071a2e;
 color:white;font-size:15px
}
button{
 background:#087ac2;border:0;font-weight:bold;
 margin-top:12px
}
button:disabled{opacity:.5}
.row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.tf{background:#193a58}
.active{background:#087ac2}
.signal{
 text-align:center;font-size:30px;font-weight:bold;
 padding:18px;border-radius:10px;background:#071a2e
}
.buy{color:#20e69a}
.sell{color:#ff6262}
.wait{color:#ffd45c}
.value{font-size:20px;color:#43bdff}
.small{font-size:12px;color:#a8c6df}
.line{
 display:flex;justify-content:space-between;
 padding:9px 0;border-bottom:1px solid #29435b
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
 <div class="line"><span>Pri</span><b id="price">--</b></div>
 <div class="line"><span>Stop Loss</span><b id="sl">--</b></div>
 <div class="line"><span>Take Profit</span><b id="tp">--</b></div>
 <div class="line"><span>RSI</span><b id="rsi">--</b></div>
 <div class="line"><span>Payout</span><b id="payout">--</b></div>
 <div class="line"><span>Done</span><b id="source">--</b></div>
</div>

<div class="card">
 <div id="message" class="small">Sistèm pare.</div>
</div>

<script>
const $ = id => document.getElementById(id);

let timeframe = "1m";
let busy = false;
let lastAutoPeriod = "";
let lastAnalysisPeriod = "";
let symbolCache = {};
let candleCache = {};

const seconds = {
 "1m":60,
 "5m":300,
 "15m":900
};

function periodKey(tf) {
 return String(Math.floor(Date.now()/1000/seconds[tf]));
}

function updateTimer() {
 const size = seconds[timeframe];
 const now = Math.floor(Date.now()/1000);
 const remaining = size - (now % size);

 const m = Math.floor(remaining/60);
 const s = remaining%60;

 $("timer").textContent =
 String(m).padStart(2,"0")+":"+
 String(s).padStart(2,"0");

 if ($("auto").checked && remaining === 1) {
   const key = periodKey(timeframe);
   if (lastAutoPeriod !== key) {
     lastAutoPeriod = key;
     setTimeout(() => analyze(), 1200);
   }
 }
}

async function api(path) {
 const response = await fetch(path);
 const data = await response.json();

 if (!response.ok || data.ok === false) {
   throw new Error(data.error || data.message || "Erè API");
 }

 return data;
}

async function loadSymbols() {
 $("connection").textContent = "Koneksyon...";
 $("message").textContent = "Chajman pè yo...";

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
       item.name + (item.payout != null
       ? " • "+item.payout+"%" : "");
     $("pair").appendChild(option);
   });

   $("connection").textContent = market.toUpperCase()+" CONNECTED";
   $("message").textContent =
     list.length+" pè disponib. Chwazi yon pè.";

 } catch(e) {
   $("connection").textContent = "DONE PA DISPONIB";
   $("message").textContent = e.message;
   $("message").className = "error";
 }
}

function setSignal(id, value) {
 $(id).textContent = value || "WAIT";
 $(id).className =
   value === "BUY" ? "buy" :
   value === "SELL" ? "sell" : "wait";
}

async function getAnalysis(tf, market, symbol) {
 const key = market+"|"+symbol+"|"+tf;
 const period = periodKey(tf);

 if (candleCache[key] &&
     candleCache[key].period === period &&
     Date.now()-candleCache[key].time < 20000) {
   return candleCache[key].result;
 }

 const url = "/candles?market="+encodeURIComponent(market)+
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

 try {
   const frames = ["1m","5m","15m"];

   const results = await Promise.all(
     frames.map(tf => getAnalysis(tf,market,symbol))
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
     a.direction === "BUY").length;

   const sells = analyses.filter(a =>
     a.direction === "SELL").length;

   let finalSignal = "WAIT";

   if (buys >= 2 && main.direction === "BUY") {
     finalSignal = "BUY";
   }

   if (sells >= 2 && main.direction === "SELL") {
     finalSignal = "SELL";
   }

   setSignal("signal",finalSignal);

   $("confirm").textContent =
     Math.max(buys,sells)+"/3";

   $("price").textContent =
     main.price != null ? main.price : "--";

   $("sl").textContent =
     finalSignal !== "WAIT" && main.sl != null
     ? main.sl.toFixed(6) : "--";

   $("tp").textContent =
     finalSignal !== "WAIT" && main.tp != null
     ? main.tp.toFixed(6) : "--";

   $("rsi").textContent =
     main.rsi != null ? main.rsi : "--";

   $("payout").textContent =
     results[0].payout != null
     ? results[0].payout+"%" : "N/A";

   $("source").textContent = results[0].source;

   $("message").className = "small";

   if (finalSignal === "WAIT") {
     $("message").textContent =
       "WAIT: Konfimasyon yo pa ase. Pa gen antre konfime.";
   } else {
     $("message").textContent =
       "SIYAL "+finalSignal+
       " • Analiz teknik konfime. Pa gen garanti pwofi.";
   }

   lastAnalysisPeriod = periodKey(timeframe);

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

function analyzeData(candles) {
 const completed = candles.filter(c => c.complete !== false);

 if (completed.length < 40) {
   return {direction:"WAIT"};
 }

 const close = completed.map(c => Number(c.close));

 function emaLocal(values,period) {
   const k=2/(period+1);
   let e=values.slice(0,period)
     .reduce((a,b)=>a+b,0)/period;

   for(let i=period;i<values.length;i++){
     e=values[i]*k+e*(1-k);
   }
   return e;
 }

 function rsiLocal(values) {
   let up=0,down=0;
   for(let i=values.length-14;i<values.length;i++){
     const d=values[i]-values[i-1];
     if(d>0)up+=d;
     else down-=d;
   }
   if(down===0)return 100;
   const rs=up/down;
   return 100-(100/(1+rs));
 }

 const fast=emaLocal(close,12);
 const slow=emaLocal(close,26);
 const strength=rsiLocal(close);
 const last=completed[completed.length-1];

 let score=0;

 if(fast>slow)score++;
 if(fast<slow)score--;
 if(last.close>fast)score++;
 if(last.close<fast)score--;
 if(strength>=50 && strength<70)score++;
 if(strength<50 && strength>30)score++;

 let direction="WAIT";
 if(score>=2)direction="BUY";
 if(score<=-2)direction="SELL";

 const ranges=completed.slice(-14).map(c=>c.high-c.low);
 const atr=ranges.reduce((a,b)=>a+b,0)/ranges.length;

 let sl=null,tp=null;

 if(direction==="BUY"){
   sl=last.close-atr*1.5;
   tp=last.close+atr*2;
 }
 if(direction==="SELL"){
   sl=last.close+atr*1.5;
   tp=last.close-atr*2;
 }

 return {
   direction,
   price:last.close,
   rsi:Number(strength.toFixed(2)),
   sl,tp
 };
}

$("market").addEventListener("change",loadSymbols);

$("analyze").addEventListener("click",analyze);

document.querySelectorAll("[data-tf]").forEach(button=>{
 button.addEventListener("click",()=>{
   timeframe=button.dataset.tf;

   document.querySelectorAll("[data-tf]").forEach(b=>
     b.classList.toggle("active",b===button)
   );

   lastAutoPeriod="";
   updateTimer();
   $("message").textContent =
     "Timeframe chanje pou "+timeframe.toUpperCase();
 });
});

async function start(){
 await loadSymbols();
 updateTimer();
 setInterval(updateTimer,250);
}

start();
</script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }

    if (path === "/health") {
      return json({
        ok:true,
        service:"ORIJ TRADING AI PRO",
        otcfeed_key_configured:!!env.OTCFEED_API_KEY,
        twelve_data_key_configured:!!env.TWELVE_DATA_API_KEY
      });
    }

    if (path === "/symbols") {
      try {
        const market = url.searchParams.get("market") || "otc";

        const symbols = market === "forex"
          ? await getForexSymbols(env)
          : await getOTCSymbols(env);

        return json({
          ok:true,
          market,
          count:symbols.length,
          symbols
        });
      } catch(e) {
        return json({
          ok:false,
          error:e.message
        }, 400);
      }
    }

    if (path === "/candles") {
      try {
        const market = url.searchParams.get("market") || "otc";
        const symbol = url.searchParams.get("symbol");
        const tf = url.searchParams.get("tf") || "1m";

        if (!symbol) {
          return json({
            ok:false,
            error:"Symbol manke"
          },400);
        }

        const result = await loadCandles(
          env,market,symbol,tf
        );

        return json({
          ok:true,
          market,
          symbol,
          timeframe:tf,
          count:result.candles.length,
          candles:result.candles,
          payout:result.payout,
          source:result.source
        });

      } catch(e) {
        return json({
          ok:false,
          error:e.message
        },400);
      }
    }

    if (path === "/" || path === "/index.html") {
      return new Response(page(), {
        headers:{
          "content-type":"text/html; charset=utf-8",
          "cache-control":"no-store" 
        }
      });
    }

    return json({
      ok:false,
      error:"Route pa jwenn"
    },404);
  }
}; 
