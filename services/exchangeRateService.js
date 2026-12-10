
const Currency = require("../models/Currency");

const API_KEY = process.env.EXCHANGE_RATE_API_KEY;
const API_URL = `https://v6.exchangerate-api.com/v6/${API_KEY}/latest/INR`;

async function updateExchangeRates() {
  try {
    if (!API_KEY) {
      throw new Error("EXCHANGE_RATE_API_KEY missing in .env");
    }

    const response = await fetch(API_URL);
    const data = await response.json();

    if (!response.ok || data.result !== "success") {
      throw new Error(data["error-type"] || "Exchange rate API failed");
    }

    const rates = data.conversion_rates;
    const supportedCodes = [
      "KWD", "AED", "SAR", "QAR", "OMR",
      "BHD", "SGD", "THB", "MYR", "VND"
    ];

    let updated = 0;

    for (const code of supportedCodes) {
      const rateFromINR = rates[code];

      if (!Number.isFinite(rateFromINR) || rateFromINR <= 0) {
        console.log(`Rate unavailable for ${code}`);
        continue;
      }

      const rateToINR = 1 / rateFromINR;

      await Currency.updateOne(
        { code },
        {
          $set: {
            rateToINR,
            rateSource: "api",
            rateUpdatedAt: new Date()
          }
        }
      );

      updated++;
    }

    await Currency.updateOne(
      { code: "INR" },
      {
        $set: {
          rateToINR: 1,
          rateSource: "api",
          rateUpdatedAt: new Date()
        }
      }
    );

    console.log(`Exchange rates updated successfully: ${updated} currencies`);
    return { success: true, updated };
  } catch (error) {
    console.error("Exchange rate update failed:", error.message);
    return { success: false, message: error.message };
  }
}

module.exports = { updateExchangeRates };
