/* =====================================================
   ORIJ TRADING AI PRO
   WORKER.JS — PART 1/3
   API CONNECTIONS + CANDLE MANAGEMENT
===================================================== */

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
  "1m": {
    otc: "1m",
    twelve: "1min",
    seconds: 60
  },
  "5m": {
    otc: "5m",
    twelve: "5min",
    seconds: 300
  },
  "15m": {
    otc: "15m",
    twelve: "15min",
    seconds: 900
  }
};

function number(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSymbol(symbol) {
  return String(symbol || "").trim().toUpperCase();
}

function parseCandleTime(value) {
  if (typeof value === "number") {
    return value > 1000000000000
      ? Math.floor(value / 1000)
      : Math.floor(value);
  }

  if (typeof value === "string") {
    const n = Number(value);

    if (Number.isFinite(n) && n > 0) {
      return n > 1000000000000
        ? Math.floor(n / 1000)
        : Math.floor(n);
    }

    const parsed = Date.parse(value);

    if (Number.isFinite(parsed)) {
      return Math.floor(parsed / 1000);
    }
  }

  return 0;
}

function normalizeCandles(rows, timeframe) {
  if (!Array.isArray(rows)) return [];

  const seconds = TF[timeframe]?.seconds || 60;
  const now = Math.floor(Date.now() / 1000);

  return rows.map(c => {
    const time = parseCandleTime(
      c.time ??
      c.timestamp ??
      c.datetime ??
      c.date
    );

    const explicitStatus =
      c.complete ??
      c.is_closed ??
      c.closed;

    let complete;

    if (typeof explicitStatus === "boolean") {
      complete = explicitStatus;
    } else {
      complete = time > 0 && (time + seconds) <= now;
    }

    if (
      String(c.status || "").toLowerCase() === "open"
    ) {
      complete = false;
    }

    return {
      time,
      open: number(c.open),
      high: number(c.high),
      low: number(c.low),
      close: number(c.close),
      volume: number(c.volume),
      complete
    };
  })
  .filter(c =>
    c.time > 0 &&
    c.open > 0 &&
    c.high > 0 &&
    c.low > 0 &&
    c.close > 0 &&
    c.high >= c.low
  )
  .sort((a, b) => a.time - b.time)
  .filter((c, index, arr) =>
    index === 0 || c.time !== arr[index - 1].time
  );
}

async function fetchJSON(url, headers = {}) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "accept": "application/json",
      ...headers
    },
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();

  let data;

  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      "API a voye yon repons ki pa JSON."
    );
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `API error ${response.status}`
    );
  }

  if (
    data &&
    data.status === "error"
  ) {
    throw new Error(
      data.message || "API a retounen yon erè."
    );
  }

  return data;
}

/* =====================================================
   POCKET OPTION OTC — OTCFEED
===================================================== */

async function getOTCSymbols(env) {
  if (!env.OTCFEED_API_KEY) {
    throw new Error(
      "OTCFEED_API_KEY pa konfigire nan Cloudflare."
    );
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
  if (!env.OTCFEED_API_KEY) {
    throw new Error(
      "OTCFEED_API_KEY pa konfigire."
    );
  }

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

  return normalizeCandles(rows, timeframe);
}

/* =====================================================
   FOREX — TWELVE DATA
===================================================== */

async function getForexSymbols(env) {
  if (!env.TWELVE_DATA_API_KEY) {
    throw new Error(
      "TWELVE_DATA_API_KEY pa konfigire nan Cloudflare."
    );
  }

  const url = new URL(
    "https://api.twelvedata.com/forex_pairs"
  );

  url.searchParams.set(
    "apikey",
    env.TWELVE_DATA_API_KEY
  );

  const data = await fetchJSON(url.toString());

  const list = Array.isArray(data)
    ? data
    : data.data || [];

  return list
    .filter(item =>
      item.symbol &&
      item.currency_base &&
      item.currency_quote
    )
    .map(item => ({
      symbol: item.symbol,
      name:
        item.currency_base +
        "/" +
        item.currency_quote,
      market: "forex",
      payout: 0
    }));
}

async function getForexCandles(env, symbol, timeframe) {
  if (!env.TWELVE_DATA_API_KEY) {
    throw new Error(
      "TWELVE_DATA_API_KEY pa konfigire."
    );
  }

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
    throw new Error(
      data.message || "Forex candles error."
    );
  }

  const rows = (data.values || []).map(c => ({
    time: parseCandleTime(
      c.datetime && c.datetime.includes("T")
        ? c.datetime
        : String(c.datetime || "").replace(" ", "T") + "Z"
    ),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume
  }));

  return normalizeCandles(rows, timeframe);
}/* =====================================================
   ORIJ TRADING AI PRO
   WORKER.JS — PART 2/3
   TECHNICAL INDICATORS + MARKET ANALYSIS
===================================================== */

function calculateEMA(values, period) {
  if (!Array.isArray(values) || values.length < period) {
    return null;
  }

  const multiplier = 2 / (period + 1);

  let ema = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < values.length; i++) {
    ema =
      (values[i] - ema) * multiplier + ema;
  }

  return ema;
}

function calculateRSI(values, period = 14) {
  if (!Array.isArray(values) || values.length <= period) {
    return null;
  }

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

  if (averageGain === 0 && averageLoss === 0) {
    return 50;
  }

  if (averageLoss === 0) return 100;
  if (averageGain === 0) return 0;

  const rs = averageGain / averageLoss;

  return 100 - (100 / (1 + rs));
}

function calculateATR(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) {
    return null;
  }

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

  if (ranges.length < period) return null;

  let atr = ranges
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < ranges.length; i++) {
    atr =
      ((atr * (period - 1)) + ranges[i]) / period;
  }

  return atr;
}

/* =====================================================
   SINGLE TIMEFRAME ANALYSIS
===================================================== */

function analyzeCandles(rawCandles, timeframe = "1m") {
  const candles = (rawCandles || [])
    .filter(c => c.complete === true)
    .sort((a, b) => a.time - b.time);

  if (candles.length < 40) {
    return {
      signal: "WAIT",
      confirmation: 0,
      reason: "Pa gen ase bouji fèmen pou analiz.",
      candleTime: null
    };
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const seconds = TF[timeframe]?.seconds || 60;
  const now = Math.floor(Date.now() / 1000);

  // Pa bay siyal si dènye bouji fèmen an twò ansyen.
  if (now - (last.time + seconds) > seconds * 3) {
    return {
      signal: "WAIT",
      confirmation: 0,
      reason: "Done mache a pa ase resan.",
      candleTime: last.time
    };
  }

  const closes = candles.map(c => c.close);

  const ema12 = calculateEMA(closes, 12);
  const ema26 = calculateEMA(closes, 26);
  const rsi = calculateRSI(closes, 14);
  const atr = calculateATR(candles, 14);

  if (
    ema12 === null ||
    ema26 === null ||
    rsi === null ||
    atr === null ||
    !Number.isFinite(atr) ||
    atr <= 0
  ) {
    return {
      signal: "WAIT",
      confirmation: 0,
      reason: "Endikatè yo poko pare.",
      candleTime: last.time
    };
  }

  let buyScore = 0;
  let sellScore = 0;

  // Tandans EMA.
  if (ema12 > ema26) buyScore++;
  if (ema12 < ema26) sellScore++;

  // Pri parapò ak EMA12.
  if (last.close > ema12) buyScore++;
  if (last.close < ema12) sellScore++;

  // Direksyon bouji fèmen an.
  if (last.close > previous.close) buyScore++;
  if (last.close < previous.close) sellScore++;

  // RSI: evite antre lè mache a twò pwolonje.
  if (rsi >= 50 && rsi <= 68) buyScore++;
  if (rsi <= 50 && rsi >= 32) sellScore++;

  let signal = "WAIT";

  if (buyScore >= 3 && buyScore > sellScore) {
    signal = "BUY";
  } else if (sellScore >= 3 && sellScore > buyScore) {
    signal = "SELL";
  }

  const entry = last.close;

  const stopLoss = signal === "BUY"
    ? entry - atr * 1.5
    : signal === "SELL"
      ? entry + atr * 1.5
      : null;

  const takeProfit = signal === "BUY"
    ? entry + atr * 2
    : signal === "SELL"
      ? entry - atr * 2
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
    stopLoss: stopLoss === null
      ? null
      : Number(stopLoss.toFixed(6)),
    takeProfit: takeProfit === null
      ? null
      : Number(takeProfit.toFixed(6)),
    candleTime: last.time,
    reason: signal === "WAIT"
      ? "Konfimasyon teknik yo pa ase."
      : "Analiz baze sou bouji fèmen."
  };
}

/* =====================================================
   MULTI-TIMEFRAME CONFIRMATION
===================================================== */

function combineAnalyses(results, selectedTF = "1m") {
  const timeframes = ["1m", "5m", "15m"];

  const buy = timeframes.filter(
    tf => results[tf]?.signal === "BUY"
  ).length;

  const sell = timeframes.filter(
    tf => results[tf]?.signal === "SELL"
  ).length;

  let signal = "WAIT";

  // M1 dwe dakò ak omwen youn nan lòt timeframe yo.
  if (
    results["1m"]?.signal === "BUY" &&
    buy >= 2
  ) {
    signal = "BUY";
  } else if (
    results["1m"]?.signal === "SELL" &&
    sell >= 2
  ) {
    signal = "SELL";
  }

  const selected = results[selectedTF] || {};

  const confirmation = signal === "BUY"
    ? `${buy}/3`
    : signal === "SELL"
      ? `${sell}/3`
      : `${Math.max(buy, sell)}/3`;

  return {
    signal,
    confirmation,
    price: selected.price ?? null,
    rsi: selected.rsi ?? null,
    stopLoss: selected.stopLoss ?? null,
    takeProfit: selected.takeProfit ?? null,
    candleTime: selected.candleTime ?? null,
    selectedTimeframe: selectedTF,
    reason: signal === "WAIT"
      ? "Tann konfimasyon M1/M5/M15."
      : "M1 ak omwen yon lòt timeframe dakò.",
    timeframes: results
  };
}

/* =====================================================
   ROUTE VALIDATION HELPERS
===================================================== */

function getQuery(request) {
  return new URL(request.url).searchParams;
}

function validMarket(value) {
  return value === "otc" || value === "forex";
}

function validTimeframe(value) {
  return Object.prototype.hasOwnProperty.call(TF, value);
}
