
const mongoose = require("mongoose");

const adminSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },

    password: {
      type: String,
      required: true,
      select: false
    },

    role: {
      type: String,
      enum: ["admin"],
      default: "admin"
    },

    isActive: {
      type: Boolean,
      default: true
    },

    resetOtpHash: {
      type: String,
      select: false
    },

    resetOtpExpires: {
      type: Date,
      select: false
    },

    resetOtpAttempts: {
      type: Number,
      default: 0,
      select: false
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Admin", adminSchema);
