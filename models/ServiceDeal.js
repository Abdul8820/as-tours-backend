const mongoose = require("mongoose");

const serviceDealSchema = new mongoose.Schema({
  serviceKey: {
    type: String,
    required: true,
    index: true
  },
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: ""
  },
  imageUrl: {
    type: String,
    default: ""
  },
  price: {
    type: Number,
    default: null
  },
  currency: {
    type: String,
    default: "INR"
  },
  offerText: {
    type: String,
    default: ""
  },
  isActive: {
    type: Boolean,
    default: true
  },
  displayOrder: {
    type: Number,
    default: 0
  }
}, { timestamps: true });

module.exports = mongoose.model("ServiceDeal", serviceDealSchema);
