// ORIJ TRADING AI PRO - deployment
// ORIJ TRADING AI PRO - deployment retry
export default {
  async fetch(request, env) {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    };

    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method !== "GET") {
      return reply({ error: "Method not allowed" }, 405);
    }

    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return reply({
        ok: true,
        service: "ORIJ TRADING AI PRO",
        otcfeed_key_configured: !!env.OTCFEED_API_KEY
      });
    }

    if (url.pathname !== "/candles") {
      return reply({ error: "Unknown endpoint" }, 404);
    }

    if (!env.OTCFEED_API_KEY) {
      return reply({ error: "OTCFeed API key missing" }, 500);
    }

    const symbol = url.searchParams.get("symbol") || "";
    const tf = url.searchParams.get("tf") || "1m";
    const limit = Number(url.searchParams.get("limit") || 200);

    if (!/^po\.[A-Z0-9]+_otc$/.test(symbol)) {
      return reply({ error: "Invalid Pocket Option OTC symbol" }, 400);
    }

    if (
      !["1m", "5m", "15m"].includes(tf) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 5000
    ) {
      return reply({ error: "Invalid timeframe or limit" }, 400);
    }

    try {
      const apiUrl = new URL(
        "https://otcfeed.com/v1/candles"
      );

      apiUrl.searchParams.set("symbol", symbol);
      apiUrl.searchParams.set("tf", tf);
      apiUrl.searchParams.set("limit", String(limit));

      const response = await fetch(apiUrl.toString(), {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${env.OTCFEED_API_KEY}`,
          "Accept": "application/json"
        }
      });

      const body = await response.text();

      let data;

      try {
        data = JSON.parse(body);
      } catch {
        return reply({
          error: "Invalid response from OTCFeed",
          status: response.status
        }, 502);
      }

      if (!response.ok) {
        return reply({
          error: "OTCFeed request failed",
          details: data
        }, response.status);
      }

      if (!Array.isArray(data.candles)) {
        return reply({
          error: "No valid candle data received",
          details: data
        }, 502);
      }

      return reply({
        ok: true,
        source: "OTCFeed",
        broker: "Pocket Option",
        symbol,
        timeframe: tf,
        count: data.candles.length,
        payout: data.payout || null,
        candles: data.candles
      });

    } catch (error) {
      return reply({
        error: "OTCFeed connection failed"
      }, 502);
    }
  }
};
