export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const url = new URL(request.url);

    if (!env.OTCFEED_API_KEY) {
      return Response.json(
        { error: "API key missing" },
        { status: 500, headers: cors }
      );
    }

    if (url.pathname !== "/candles") {
      return Response.json(
        { error: "Unknown endpoint" },
        { status: 404, headers: cors }
      );
    }

    const symbol = url.searchParams.get("symbol") || "";
    const tf = url.searchParams.get("tf") || "1m";
    const limit = Number(url.searchParams.get("limit") || 100);

    if (!symbol.startsWith("po.") || !symbol.endsWith("_otc")) {
      return Response.json(
        { error: "Invalid OTC symbol" },
        { status: 400, headers: cors }
      );
    }

    if (!["1m", "5m", "15m"].includes(tf) ||
        !Number.isInteger(limit) || limit < 1 || limit > 500) {
      return Response.json(
        { error: "Invalid timeframe or limit" },
        { status: 400, headers: cors }
      );
    }

    try {
      const response = await fetch(
        "https://otcfeed.com/v1/candles?symbol=" +
        encodeURIComponent(symbol) +
        "&tf=" + tf +
        "&limit=" + limit,
        {
          headers: {
            "Authorization": "Bearer " + env.OTCFEED_API_KEY
          }
        }
      );

      const data = await response.json();

      return Response.json(data, {
        status: response.status,
        headers: cors
      });

    } catch (error) {
      return Response.json(
        { error: "OTCFeed connection failed" },
        { status: 502, headers: cors }
      );
    }
  }
};
