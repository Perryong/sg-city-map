import rates from "../assets/erp-rates.json" with { type: "json" };

const body = JSON.stringify(rates);

export default function handler(_req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
  res.end(body);
}
