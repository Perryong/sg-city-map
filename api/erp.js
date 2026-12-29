// /api/erp: the ERP rate table in force today in Singapore. When LTA revises rates, add a table with tools/build-erp.mjs.
import tables from "../assets/erp-rates.json" with { type: "json" };
import { erpClock, erpTable } from "../public/erp-schedule.js";

export default function handler(_req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=600, s-maxage=3600");
  res.end(JSON.stringify(erpTable(tables, erpClock(new Date()).date)));
}
