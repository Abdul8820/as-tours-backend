
const mongoose = require("mongoose");

const serviceSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  key: { type: String, required: true, unique: true },
  description: { type: String, default: "" },
  isActive: { type: Boolean, default: true },
  isVisible: { type: Boolean, default: true },
  displayOrder: { type: Number, default: 0 },
  channels: {
    customerApp: { type: Boolean, default: true },
    website: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true }
  }
}, { timestamps: true });

module.exports = mongoose.model("Service", serviceSchema);
