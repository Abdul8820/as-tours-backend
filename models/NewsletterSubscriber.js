const mongoose = require("mongoose");

const newsletterSubscriberSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  },
  source: {
    type: String,
    enum: ["app", "website"],
    default: "website"
  },
  preferences: {
    flightOffers: { type: Boolean, default: true },
    umrahOffers: { type: Boolean, default: true },
    travelUpdates: { type: Boolean, default: true }
  },
  isSubscribed: { type: Boolean, default: true },
  subscribedAt: { type: Date, default: Date.now },
  unsubscribedAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model("NewsletterSubscriber", newsletterSubscriberSchema);
