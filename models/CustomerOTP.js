const mongoose = require("mongoose");

const customerOTPSchema = new mongoose.Schema(
  {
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

    channel: {
      type: String,
      enum: ["email", "whatsapp"],
      default: "email",
      required: true,
    },

    purpose: {
      type: String,
      required: true,
      enum: [
        "verify-email",
        "reset-password",
        "verify-mobile",
        "whatsapp-login",
        "email-login",
      ],
    },

    otpHash: {
      type: String,
      required: true,
    },

    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },

    attempts: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

customerOTPSchema.index(
  { email: 1, purpose: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: "string" } },
  }
);

customerOTPSchema.index(
  { mobile: 1, purpose: 1 },
  {
    unique: true,
    partialFilterExpression: { mobile: { $type: "string" } },
  }
);

module.exports =
  mongoose.models.CustomerOTP ||
  mongoose.model("CustomerOTP", customerOTPSchema);