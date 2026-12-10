const express = require("express");
const router = express.Router();
const Currency = require("../models/Currency");
const adminAuth = require("../middleware/adminAuth");

const DEFAULT_CURRENCIES = [
  ["INR", "Indian Rupee", "₹", 1, true],
  ["KWD", "Kuwaiti Dinar", "KD"],
  ["AED", "UAE Dirham", "د.إ"],
  ["SAR", "Saudi Riyal", "﷼"],
  ["QAR", "Qatari Riyal", "ر.ق"],
  ["OMR", "Omani Rial", "ر.ع."],
  ["BHD", "Bahraini Dinar", "د.ب"],
  ["SGD", "Singapore Dollar", "S$"],
  ["THB", "Thai Baht", "฿"],
  ["MYR", "Malaysian Ringgit", "RM"],
  ["VND", "Vietnamese Dong", "₫"],
];

async function seedCurrencies() {
  await Currency.bulkWrite(DEFAULT_CURRENCIES.map(([code, name, symbol, rateToINR, isBase]) => ({
    updateOne: {
      filter: { code },
      update: { $setOnInsert: { code, name, symbol, ...(rateToINR ? { rateToINR } : {}), isBase: !!isBase, isActive: true } },
      upsert: true,
    },
  })));
}

router.use(async (req, res, next) => {
  try { await seedCurrencies(); next(); }
  catch (error) { res.status(500).json({ success: false, message: "Currency initialization failed", error: error.message }); }
});

// Public: active currencies only
router.get("/", async (req, res) => {
  try {
    const currencies = await Currency.find({ isActive: true }).select("code name symbol rateToINR isBase isActive rateUpdatedAt").sort({ isBase: -1, code: 1 });
    res.json({ success: true, currencies });
  } catch (error) { res.status(500).json({ success: false, message: error.message }); }
});

// Public: display conversion. amount is denominated in `from`.
router.get("/convert", async (req, res) => {
  try {
    const amount = Number(req.query.amount);
    const from = String(req.query.from || "INR").toUpperCase();
    const to = String(req.query.to || "INR").toUpperCase();
    if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ success: false, message: "Invalid amount" });
    const [source, target] = await Promise.all([
      Currency.findOne({ code: from, isActive: true }),
      Currency.findOne({ code: to, isActive: true }),
    ]);
    if (!source || !target) return res.status(404).json({ success: false, message: "Currency not found or inactive" });
    if (!(source.rateToINR > 0) || !(target.rateToINR > 0)) return res.status(409).json({ success: false, message: "Exchange rate is not configured by admin" });
    const convertedAmount = amount * source.rateToINR / target.rateToINR;
    res.json({ success: true, amount, from, to, convertedAmount: Number(convertedAmount.toFixed(2)), sourceRateToINR: source.rateToINR, targetRateToINR: target.rateToINR });
  } catch (error) { res.status(500).json({ success: false, message: error.message }); }
});

// Admin: all currencies
router.get("/admin", adminAuth, async (req, res) => {
  try { res.json({ success: true, currencies: await Currency.find({}).sort({ isBase: -1, code: 1 }) }); }
  catch (error) { res.status(500).json({ success: false, message: error.message }); }
});

// Admin: add currency
router.post("/admin", adminAuth, async (req, res) => {
  try {
    const code = String(req.body.code || "").trim().toUpperCase();
    const name = String(req.body.name || "").trim();
    const symbol = String(req.body.symbol || "").trim();
    const rateToINR = Number(req.body.rateToINR);
    if (!/^[A-Z]{3}$/.test(code) || !name || !symbol || !Number.isFinite(rateToINR) || rateToINR <= 0) {
      return res.status(400).json({ success: false, message: "Enter a valid 3-letter code, name, symbol and positive INR exchange rate." });
    }
    if (code === "INR") return res.status(400).json({ success: false, message: "INR is the fixed base currency." });
    const currency = await Currency.create({ code, name, symbol, rateToINR, isActive: req.body.isActive !== false, rateSource: "manual", rateUpdatedAt: new Date() });
    res.status(201).json({ success: true, currency });
  } catch (error) { res.status(400).json({ success: false, message: error.code === 11000 ? "Currency code already exists" : error.message }); }
});

// Admin: edit rate, name, symbol, active status
router.put("/admin/:code", adminAuth, async (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const currency = await Currency.findOne({ code });
    if (!currency) return res.status(404).json({ success: false, message: "Currency not found" });
    if (code === "INR") return res.status(400).json({ success: false, message: "INR is fixed and cannot be edited." });
    if (req.body.name !== undefined) currency.name = String(req.body.name).trim();
    if (req.body.symbol !== undefined) currency.symbol = String(req.body.symbol).trim();
    if (req.body.rateToINR !== undefined) {
      const rate = Number(req.body.rateToINR);
      if (!Number.isFinite(rate) || rate <= 0) return res.status(400).json({ success: false, message: "Exchange rate must be positive." });
      currency.rateToINR = rate; currency.rateSource = "manual"; currency.rateUpdatedAt = new Date();
    }
    if (req.body.isActive !== undefined) currency.isActive = !!req.body.isActive;
    await currency.save();
    res.json({ success: true, currency });
  } catch (error) { res.status(400).json({ success: false, message: error.message }); }
});

// Admin: delete custom currencies only
router.delete("/admin/:code", adminAuth, async (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase();
    if (code === "INR") return res.status(400).json({ success: false, message: "INR cannot be deleted." });
    const deleted = await Currency.findOneAndDelete({ code });
    if (!deleted) return res.status(404).json({ success: false, message: "Currency not found" });
    res.json({ success: true, message: `${code} deleted` });
  } catch (error) { res.status(500).json({ success: false, message: error.message }); }
});

module.exports = router;