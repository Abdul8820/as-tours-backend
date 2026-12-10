const mongoose = require("mongoose");

const whatsappPreferenceSchema = new mongoose.Schema({
  whatsappNumber: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  language: {
    type: String,
    enum: ["en", "hi", "te", "ta", "ml", "kn"],
    default: "en"
  }
}, { timestamps: true });

module.exports = mongoose.model(
  "WhatsAppPreference",
  whatsappPreferenceSchema
);
