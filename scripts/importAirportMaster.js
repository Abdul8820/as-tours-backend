require("dotenv").config();

const mongoose = require("mongoose");
const { parse } = require("csv-parse/sync");
const Airport = require("../models/Airport");

const countries = {
  IN: "India",
  KW: "Kuwait",
  SA: "Saudi Arabia",
  AE: "UAE",
  QA: "Qatar",
  BH: "Bahrain",
  OM: "Oman",
  SG: "Singapore",
  TH: "Thailand",
  MY: "Malaysia",
  VN: "Vietnam"
};

async function main() {
  console.log("Downloading complete airport database...");

  const response = await fetch(
    "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv"
  );

  if (!response.ok) throw new Error("Airport data download failed");

  const csv = await response.text();

  const rows = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    bom: true
  });

  const allowedTypes = [
    "large_airport",
    "medium_airport",
    "small_airport"
  ];

  const airportMap = new Map();

  for (const row of rows) {
    const country = countries[row.iso_country];
    const code = String(row.iata_code || "").trim().toUpperCase();

    if (
      !country ||
      !code ||
      !allowedTypes.includes(row.type)
    ) continue;

    airportMap.set(code, {
      code,
      name: row.name,
      city: row.municipality || row.name,
      country,
      latitude: Number(row.latitude_deg),
      longitude: Number(row.longitude_deg)
    });
  }

  const airports = [...airportMap.values()];

  if (!airports.length) {
    throw new Error("No airport records found. Database not changed.");
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const operations = airports.map(airport => ({
    updateOne: {
      filter: { code: airport.code },
      update: {
        $set: airport,
        $setOnInsert: { isActive: true }
      },
      upsert: true
    }
  }));

  let result = { upsertedCount: 0, modifiedCount: 0 };

  for (let i = 0; i < operations.length; i += 500) {
    const batch = operations.slice(i, i + 500);
    const r = await Airport.bulkWrite(batch, { ordered: false });
    result.upsertedCount += r.upsertedCount;
    result.modifiedCount += r.modifiedCount;
  }

  const totals = await Airport.aggregate([
    { $match: { isActive: true, country: { $in: Object.values(countries) } } },
    { $group: { _id: "$country", count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]);

  console.log("\nAIRPORT IMPORT SUCCESSFUL");
  console.log("Imported airport records:", airports.length);
  console.log("New records:", result.upsertedCount);
  console.log("Updated records:", result.modifiedCount);
  console.log("\nCOUNTRY-WISE AIRPORT COUNT:");
  console.table(totals);

  await mongoose.disconnect();
}

main().catch(async error => {
  console.error("IMPORT ERROR:", error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
