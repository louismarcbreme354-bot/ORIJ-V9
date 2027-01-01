const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Content-Type"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: JSON_HEADERS
  });
}

function cors() {
  return new Response(null, {
    status: 204,
    headers: JSON_HEADERS
  });
}

const TF = {
  "1m": { otc: "1m", twelve: "1min", seconds: 60 },
  "5m": { otc: "5m", twelve: "5min", seconds: 300 },
  "15m": { otc: "15m", twelve: "15min", seconds: 900 }
};

function number(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSymbol(symbol) {
  return String(symbol || "").trim().toUpperCase();
}

function normalizeCandles(rows) {
  if (!Array.isArray(rows)) return [];

  return rows.map(c => ({
    time: number(c.time ?? c.timestamp ?? c.datetime),
    open: number(c.open),
    high: number(c.high),
    low: number(c.low),
    close: number(c.close),
    volume: number(c.volume),
    complete: c.complete !== false &&
              c.is_closed !== false &&
              String(c.status || "").toLowerCase() !== "open"
  }))
  .filter(c =>
    c.time > 0 &&
    c.open > 0 &&
    c.high > 0 &&
    c.low > 0 &&
    c.close > 0
  )
  .sort((a, b) => a.time - b.time);
}

async function fetchJSON(url, headers = {}) {
  const response = await fetch(url, {
    headers: {
      "accept": "application/json",
      ...headers
    }
  });

  const text = await response.text();

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Repons API a pa yon JSON valab.");
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `API error ${response.status}`
    );
  }

  return data;
}

/* =========================
   POCKET OPTION OTC / OTCFEED
========================= */

async function getOTCSymbols(env) {
  if (!env.OTCFEED_API_KEY) {
    throw new Error("OTCFEED_API_KEY pa konfigire.");
  }

  const data = await fetchJSON(
    "https://api.otcfeed.com/v1/symbols",
    {
      "x-api-key": env.OTCFEED_API_KEY
    }
  );

  const list = Array.isArray(data)
    ? data
    : data.symbols || data.data || [];

  return list
    .filter(item => {
      const symbol = String(
        item.symbol || item.name || ""
      ).toLowerCase();

      return (
        symbol.startsWith("po.") &&
        symbol.includes("_otc") &&
        item.live !== false &&
        String(item.status || "").toLowerCase() !== "closed"
      );
    })
    .map(item => ({
      symbol: item.symbol || item.name,
      name: item.name || item.symbol,
      market: "otc",
      payout: number(item.payout, 0)
    }));
}

async function getOTCCandles(env, symbol, timeframe) {
  const tf = TF[timeframe];

  if (!tf) {
    throw new Error("Timeframe OTC pa valab.");
  }

  const url = new URL(
    "https://api.otcfeed.com/v1/candles"
  );

  url.searchParams.set("symbol", symbol);
  url.searchParams.set("timeframe", tf.otc);
  url.searchParams.set("limit", "120");

  const data = await fetchJSON(url.toString(), {
    "x-api-key": env.OTCFEED_API_KEY
  });

  const rows = Array.isArray(data)
    ? data
    : data.candles || data.data || [];

  return normalizeCandles(rows);
}

/* =========================
   FOREX / TWELVE DATA
========================= */

async function getForexSymbols(env) {
  if (!env.TWELVE_DATA_API_KEY) {
    throw new Error("TWELVE_DATA_API_KEY pa konfigire.");
  }

  const data = await fetchJSON(
    "https://api.twelvedata.com/forex_pairs"
  );

  if (data.status === "error") {
    throw new Error(data.message || "Forex API error.");
  }

  const list = data.data || data;

  return list
    .filter(item =>
      item.symbol &&
      item.currency_base &&
      item.currency_quote
    )
    .map(item => ({
      symbol: item.symbol,
      name: item.currency_base + "/" + item.currency_quote,
      market: "forex",
      payout: 0
    }));
}

async function getForexCandles(env, symbol, timeframe) {
  const tf = TF[timeframe];

  if (!tf) {
    throw new Error("Timeframe Forex pa valab.");
  }

  const url = new URL(
    "https://api.twelvedata.com/time_series"
  );

  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", tf.twelve);
  url.searchParams.set("outputsize", "120");
  url.searchParams.set("apikey", env.TWELVE_DATA_API_KEY);
  url.searchParams.set("timezone", "UTC");

  const data = await fetchJSON(url.toString());

  if (data.status === "error" || data.code) {
    throw new Error(data.message || "Forex candles error.");
  }

  return normalizeCandles(
    (data.values || []).map(c => ({
      time: Math.floor(
        new Date(c.datetime.replace(" ", "T") + "Z").getTime() / 1000
      ),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      complete: true
    }))
  );
}/* =========================
   TECHNICAL INDICATORS
========================= */

function calculateEMA(values, period) {
  if (values.length < period) return null;

  const multiplier = 2 / (period + 1);
  let ema = values[0];

  for (let i = 1; i < values.length; i++) {
    ema = (values[i] - ema) * multiplier + ema;
  }

  return ema;
}

function calculateRSI(values, period = 14) {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gains += change;
    else losses -= change;
  }

  let averageGain = gains / period;
  let averageLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);

    averageGain =
      ((averageGain * (period - 1)) + gain) / period;

    averageLoss =
      ((averageLoss * (period - 1)) + loss) / period;
  }

  if (averageLoss === 0) return 100;

  const rs = averageGain / averageLoss;

  return 100 - (100 / (1 + rs));
}

function calculateATR(candles, period = 14) {
  if (candles.length <= period) return null;

  const ranges = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const range = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    );

    ranges.push(range);
  }

  let atr = ranges
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < ranges.length; i++) {
    atr = ((atr * (period - 1)) + ranges[i]) / period;
  }

  return atr;
}

/* =========================
   MARKET ANALYSIS
========================= */

function analyzeCandles(rawCandles) {
  const candles = rawCandles.filter(c => c.complete);

  if (candles.length < 40) {
    return {
      signal: "WAIT",
      confirmation: 0,
      reason: "Pa gen ase bouji fèmen pou analiz."
    };
  }

  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const ema12 = calculateEMA(closes, 12);
  const ema26 = calculateEMA(closes, 26);
  const rsi = calculateRSI(closes, 14);
  const atr = calculateATR(candles, 14);

  if (
    ema12 === null ||
    ema26 === null ||
    rsi === null ||
    atr === null
  ) {
    return {
      signal: "WAIT",
      confirmation: 0,
      reason: "Endikatè yo poko pare."
    };
  }

  let buyScore = 0;
  let sellScore = 0;

  if (ema12 > ema26) buyScore++;
  if (ema12 < ema26) sellScore++;

  if (last.close > ema12) buyScore++;
  if (last.close < ema12) sellScore++;

  if (last.close > previous.close) buyScore++;
  if (last.close < previous.close) sellScore++;

  if (rsi >= 50 && rsi <= 68) buyScore++;
  if (rsi <= 50 && rsi >= 32) sellScore++;

  let signal = "WAIT";

  if (buyScore >= 3 && buyScore > sellScore) {
    signal = "BUY";
  } else if (sellScore >= 3 && sellScore > buyScore) {
    signal = "SELL";
  }

  const entry = last.close;

  const sl = signal === "BUY"
    ? entry - (atr * 1.5)
    : signal === "SELL"
      ? entry + (atr * 1.5)
      : null;

  const tp = signal === "BUY"
    ? entry + (atr * 2)
    : signal === "SELL"
      ? entry - (atr * 2)
      : null;

  return {
    signal,
    confirmation: Math.max(buyScore, sellScore),
    buyScore,
    sellScore,
    price: entry,
    rsi: Number(rsi.toFixed(2)),
    ema12: Number(ema12.toFixed(6)),
    ema26: Number(ema26.toFixed(6)),
    atr: Number(atr.toFixed(6)),
    stopLoss: sl === null ? null : Number(sl.toFixed(6)),
    takeProfit: tp === null ? null : Number(tp.toFixed(6)),
    candleTime: last.time,
    reason: signal === "WAIT"
      ? "Konfimasyon yo pa ase."
      : "Siyal konfime sou bouji fèmen."
  };
}

function combineAnalyses(results) {
  const values = Object.values(results);

  const buy = values.filter(x => x.signal === "BUY").length;
  const sell = values.filter(x => x.signal === "SELL").length;

  let signal = "WAIT";

  if (results["1m"]?.signal === "BUY" && buy >= 2) {
    signal = "BUY";
  } else if (results["1m"]?.signal === "SELL" && sell >= 2) {
    signal = "SELL";
  }

  const selected = results["1m"] || {};

  return {
    signal,
    confirmation: signal === "BUY"
      ? `${buy}/3`
      : signal === "SELL"
        ? `${sell}/3`
        : `${Math.max(buy, sell)}/3`,
    price: selected.price ?? null,
    rsi: selected.rsi ?? null,
    stopLoss: selected.stopLoss ?? null,
    takeProfit: selected.takeProfit ?? null,
    reason: signal === "WAIT"
      ? "Tann konfimasyon M1/M5/M15."
      : "M1 ak omwen yon lòt timeframe dakò.",
    timeframes: results
  };
}

/* =========================
   ROUTE HELPERS
========================= */

function getQuery(request) {
  return new URL(request.url).searchParams;
}

function validMarket(value) {
  return value === "otc" || value === "forex";
}

function validTimeframe(value) {
  return Object.prototype.hasOwnProperty.call(TF, value);
}/* =========================
   ORIJ TRADING AI PRO
   HTML INTERFACE
========================= */

const HTML = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#07111f">
<title>ORIJ TRADING AI PRO</title>

<style>
*{box-sizing:border-box}
body{
  margin:0;
  padding:15px;
  background:#07111f;
  color:#fff;
  font-family:Arial,sans-serif
}
.container{max-width:600px;margin:auto}
header{text-align:center;padding:15px}
.logo{
  font-size:34px;
  font-weight:900;
  color:#00e5a0;
  letter-spacing:2px
}
.subtitle{color:#91a5bd;font-size:12px}
.card{
  background:#101f32;
  border:1px solid #203650;
  border-radius:14px;
  padding:16px;
  margin-bottom:14px
}
label{display:block;color:#a9bdd2;margin:12px 0 7px}
select,button{
  width:100%;
  padding:13px;
  border-radius:9px;
  border:1px solid #34506b;
  background:#091727;
  color:white;
  font-size:15px
}
button{cursor:pointer;font-weight:bold}
button.active,.primary{
  background:#00a978;
  border-color:#00a978;
  color:#001b13
}
.tf{display:flex;gap:8px}
.tf button{flex:1}
.status{color:#00e5a0;font-size:13px}
.signal{
  text-align:center;
  font-size:35px;
  font-weight:900;
  padding:20px
}
.buy{color:#00e5a0}
.sell{color:#ff526b}
.wait{color:#ffcf57}
.grid{
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:10px
}
.metric{
  background:#091727;
  padding:12px;
  border-radius:9px
}
.metric small{display:block;color:#91a5bd}
.metric strong{display:block;margin-top:7px;font-size:17px}
.note{font-size:12px;color:#91a5bd;line-height:1.5}
.row{display:flex;align-items:center;gap:8px}
.row input{width:18px;height:18px}
</style>
</head>

<body>
<div class="container">

<header>
  <div class="logo">ORIJ</div>
  <div><b>TRADING AI PRO</b></div>
  <div class="subtitle">PROFESSIONAL SIGNAL SYSTEM</div>
  <div class="subtitle">FOREX + POCKET OPTION OTC</div>
</header>

<div class="card">
  <div class="status" id="connection">Connexion en cours...</div>

  <label>Marché</label>
  <select id="market">
    <option value="otc">POCKET OPTION OTC</option>
    <option value="forex">FOREX</option>
  </select>

  <label>Choisir une paire</label>
  <select id="symbol">
    <option value="">Chargement des paires...</option>
  </select>

  <label>Timeframe d'entrée</label>
  <div class="tf">
    <button class="active" data-tf="1m">M1</button>
    <button data-tf="5m">M5</button>
    <button data-tf="15m">M15</button>
  </div>

  <div class="row" style="margin-top:15px">
    <input type="checkbox" id="automatic" checked>
    <label for="automatic" style="margin:0">Analiz otomatik</label>
  </div>

  <button class="primary" id="analyze" style="margin-top:15px">
    ANALYZE MARKET
  </button>
</div>

<div class="card">
  <div class="subtitle">SIYAL ANALIZ</div>
  <div class="signal wait" id="signal">WAIT</div>
  <div style="text-align:center">
    Konfimasyon: <b id="confirmation">0/3</b>
  </div>
  <p class="note" id="reason" style="text-align:center">
    Ap tann done mache a...
  </p>
</div>

<div class="card">
  <div class="grid">
    <div class="metric">
      <small>Pri aktyèl</small>
      <strong id="price">--</strong>
    </div>
    <div class="metric">
      <small>RSI 14</small>
      <strong id="rsi">--</strong>
    </div>
    <div class="metric">
      <small>STOP LOSS</small>
      <strong id="sl">--</strong>
    </div>
    <div class="metric">
      <small>TAKE PROFIT</small>
      <strong id="tp">--</strong>
    </div>
    <div class="metric">
      <small>Timeframe</small>
      <strong id="timeframe">M1</strong>
    </div>
    <div class="metric">
      <small>Payout</small>
      <strong id="payout">--</strong>
    </div>
  </div>
</div>

<div class="card">
  <div class="subtitle">SOUS DONE</div>
  <p id="source">--</p>
  <div class="subtitle">DÈNYE BOUJI FÈMEN</div>
  <p id="candleTime">--</p>
  <div class="subtitle">TAN KI RETE</div>
  <div style="font-size:25px;font-weight:bold" id="countdown">--:--</div>
</div>

<p class="note">
ORIJ bay analiz teknik, li pa garanti rezilta tranzaksyon.
Toujou verifye pri ak kondisyon mache a anvan ou pran desizyon.
</p>

</div>

<script>
(function(){
  var market = document.getElementById("market");
  var symbol = document.getElementById("symbol");
  var signal = document.getElementById("signal");
  var connection = document.getElementById("connection");
  var selectedTF = "1m";
  var busy = false;
  var lastResult = null;
  var timer = null;

  function api(path){
    return fetch(path,{cache:"no-store"}).then(function(r){
      return r.json().then(function(data){
        if(!r.ok) throw new Error(data.error || "API error");
        return data;
      });
    });
  }

  function showError(error){
    connection.textContent = "ERÈ: " + error.message;
    connection.style.color = "#ff526b";
    signal.textContent = "WAIT";
    signal.className = "signal wait";
  }

  function loadSymbols(){
    connection.textContent = "Chajman pè yo...";
    symbol.innerHTML = "<option>Chargement...</option>";

    api("/symbols?market=" + market.value)
      .then(function(data){
        var list = data.symbols || [];
        symbol.innerHTML = "";

        if(!list.length){
          symbol.innerHTML = "<option value=''>Pa gen pè disponib</option>";
          connection.textContent = "Pa gen enstriman disponib.";
          return;
        }

        list.forEach(function(item){
          var option = document.createElement("option");
          option.value = item.symbol;
          option.textContent = item.name || item.symbol;
          option.dataset.payout = item.payout || 0;
          symbol.appendChild(option);
        });

        connection.textContent = market.value.toUpperCase() + " CONNECTED";
        analyze();
      })
      .catch(showError);
  }

  function analyze(){
    if(busy || !symbol.value) return;
    busy = true;

    connection.textContent = "Analiz mache a...";

    api("/analyze?market=" + market.value +
        "&symbol=" + encodeURIComponent(symbol.value))
      .then(function(data){
        lastResult = data;

        var s = data.signal || "WAIT";
        signal.textContent = s;
        signal.className = "signal " +
          (s === "BUY" ? "buy" : s === "SELL" ? "sell" : "wait");

        document.getElementById("confirmation").textContent =
          data.confirmation || "0/3";

        document.getElementById("reason").textContent =
          data.reason || "";

        document.getElementById("price").textContent =
          data.price == null ? "--" : data.price;

        document.getElementById("rsi").textContent =
          data.rsi == null ? "--" : data.rsi;

        document.getElementById("sl").textContent =
          data.stopLoss == null ? "--" : data.stopLoss;

        document.getElementById("tp").textContent =
          data.takeProfit == null ? "--" : data.takeProfit;

        document.getElementById("timeframe").textContent =
          selectedTF.toUpperCase();

        var selected = symbol.options[symbol.selectedIndex];
        document.getElementById("payout").textContent =
          selected && selected.dataset.payout
            ? selected.dataset.payout + "%"
            : "--";

        document.getElementById("source").textContent =
          market.value === "otc" ? "OTCFeed" : "Twelve Data";

        document.getElementById("candleTime").textContent =
          data.timeframes && data.timeframes[selectedTF] &&
          data.timeframes[selectedTF].candleTime
            ? new Date(data.timeframes[selectedTF].candleTime * 1000).toLocaleString()
            : "--";

        connection.textContent = "DONE • " + market.value.toUpperCase();
        connection.style.color = "#00e5a0";
      })
      .catch(showError)
      .finally(function(){busy = false;});
  }

  market.addEventListener("change",loadSymbols);
  symbol.addEventListener("change",analyze);

  document.getElementById("analyze")
    .addEventListener("click",analyze);

  document.querySelectorAll("[data-tf]").forEach(function(button){
    button.addEventListener("click",function(){
      document.querySelectorAll("[data-tf]").forEach(function(b){
        b.classList.remove("active");
      });

      button.classList.add("active");
      selectedTF = button.dataset.tf;
      document.getElementById("timeframe").textContent =
        selectedTF.toUpperCase();
      analyze();
    });
  });

  function updateCountdown(){
    var seconds = 60;

    if(selectedTF === "5m") seconds = 300;
    if(selectedTF === "15m") seconds = 900;

    var now = Math.floor(Date.now()/1000);
    var remaining = seconds - (now % seconds);

    var m = Math.floor(remaining/60);
    var s = remaining%60;

    document.getElementById("countdown").textContent =
      String(m).padStart(2,"0") + ":" +
      String(s).padStart(2,"0");
  }

  setInterval(function(){
    updateCountdown();

    if(document.getElementById("automatic").checked){
      analyze();
    }
  },20000);

  setInterval(updateCountdown,1000);

  loadSymbols();
  updateCountdown();
})();
</script>
</body>
</html>`;

/* =========================
   MAIN WORKER ROUTER
========================= */

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return cors();
    }

    if (request.method !== "GET") {
      return json({ error: "Metòd sa a pa disponib." }, 405);
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const params = url.searchParams;

    try {
      if (path === "/") {
        return new Response(HTML, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store"
          }
        });
      }

      if (path === "/health") {
        return json({
          ok: true,
          service: "ORIJ TRADING AI PRO",
          otcfeed_key_configured: !!env.OTCFEED_API_KEY,
          twelve_data_key_configured: !!env.TWELVE_DATA_API_KEY
        });
      }

      if (path === "/symbols") {
        const market = params.get("market");

        if (!validMarket(market)) {
          return json({ error: "Market dwe otc oswa forex." }, 400);
        }

        const symbols = market === "otc"
          ? await getOTCSymbols(env)
          : await getForexSymbols(env);

        return json({
          ok: true,
          market,
          count: symbols.length,
          symbols
        });
      }

      if (path === "/candles") {
        const market = params.get("market");
        const symbol = params.get("symbol");
        const timeframe = params.get("timeframe") || "1m";

        if (!validMarket(market) || !symbol || !validTimeframe(timeframe)) {
          return json({ error: "Paramèt candles yo pa valab." }, 400);
        }

        const candles = market === "otc"
          ? await getOTCCandles(env, symbol, timeframe)
          : await getForexCandles(env, symbol, timeframe);

        return json({
          ok: true,
          market,
          symbol,
          timeframe,
          count: candles.length,
          candles
        });
      }

      if (path === "/analyze") {
        const market = params.get("market");
        const symbol = params.get("symbol");

        if (!validMarket(market) || !symbol) {
          return json({ error: "Market oswa symbol pa valab." }, 400);
        }

        const results = {};

        for (const timeframe of ["1m", "5m", "15m"]) {
          const candles = market === "otc"
            ? await getOTCCandles(env, symbol, timeframe)
            : await getForexCandles(env, symbol, timeframe);

          results[timeframe] = analyzeCandles(candles);
        }

        return json({
          ok: true,
          market,
          symbol,
          ...combineAnalyses(results)
        });
      }

      if (path === "/price") {
        const market = params.get("market");
        const symbol = params.get("symbol");
        const timeframe = params.get("timeframe") || "1m";

        if (!validMarket(market) || !symbol || !validTimeframe(timeframe)) {
          return json({ error: "Paramèt price yo pa valab." }, 400);
        }

        const candles = market === "otc"
          ? await getOTCCandles(env, symbol, timeframe)
          : await getForexCandles(env, symbol, timeframe);

        const last = candles.filter(c => c.complete).slice(-1)[0];

        if (!last) {
          return json({ error: "Pa gen pri disponib." }, 404);
        }

        return json({
          ok: true,
          symbol,
          price: last.close,
          time: last.time
        });
      }

      return json({ error: "Pwen final sa a pa egziste." }, 404);

    } catch (error) {
      return json({
        ok: false,
        error: error.message || "Erè sèvè."
      }, 500);
    }
  }
};
