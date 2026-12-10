
const mongoose = require("mongoose");

const airlineMasterSchema = new mongoose.Schema(
  {
    airlineName: {
      type: String,
      required: true,
      trim: true
    },

    airlineCode: {
      type: String,
      trim: true,
      uppercase: true
    },

    from: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },

    to: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },

    flightType: {
      type: String,
      enum: ["Direct", "Transit"],
      default: "Direct"
    },

    flightNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },

    departureTime: {
      type: String,
      required: true
    },

    arrivalTime: {
      type: String,
      required: true
    },

    transitAirports: {
      type: [String],
      default: []
    },

    baggage: {
      type: String,
      default: "30KG + 7KG"
    },

    operatingDays: {
      type: [String],
      default: []
    },

    isActive: {
      type: Boolean,
      default: true
    }
  },
  {
    timestamps: true
  }
);

airlineMasterSchema.index({
  from: 1,
  to: 1,
  airlineName: 1,
  flightNumber: 1
});

module.exports = mongoose.model(
  "AirlineMaster",
  airlineMasterSchema
);
