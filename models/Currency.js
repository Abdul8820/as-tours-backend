const mongoose = require("mongoose");

const currencySchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  symbol: { type: String, required: true, trim: true },
  // INR value of one unit of this currency. INR is fixed at 1.
  rateToINR: { type: Number, default: null, min: 0 },
  isActive: { type: Boolean, default: true },
  isBase: { type: Boolean, default: false },
  rateSource: { type: String, enum: ["manual", "api"], default: "manual" },
  rateUpdatedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.models.Currency || mongoose.model("Currency", currencySchema);