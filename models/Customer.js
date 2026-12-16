
const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },

    mobile: {
      type: String,
      default: null,
      trim: true,
    },

    // Customer mobile country code
    mobileCountryCode: {
      type: String,
      default: "+91",
      trim: true,
    },

    passwordHash: {
      type: String,
      default: null,
    },

    googleId: {
      type: String,
      default: null,
      trim: true,
    },

    authProviders: {
      type: [String],
      enum: ["email", "whatsapp", "google"],
      default: [],
    },

    isEmailVerified: {
      type: Boolean,
      default: false,
    },

    isMobileVerified: {
      type: Boolean,
      default: false,
    },

    isGoogleVerified: {
      type: Boolean,
      default: false,
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports =
  mongoose.models.Customer ||
  mongoose.model("Customer", customerSchema);
