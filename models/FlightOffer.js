
const mongoose = require("mongoose");

const flightOfferSchema = new mongoose.Schema(
  {
    airline: {
      type: String,
      required: true,
      trim: true,
    },

    airlineCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },

    flightNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },

    fromAirport: {
      code: {
        type: String,
        required: true,
        uppercase: true,
        trim: true,
      },
      name: { type: String, trim: true, default: "" },
      city: { type: String, trim: true, default: "" },
      country: { type: String, trim: true, default: "" },
    },

    toAirport: {
      code: {
        type: String,
        required: true,
        uppercase: true,
        trim: true,
      },
      name: { type: String, trim: true, default: "" },
      city: { type: String, trim: true, default: "" },
      country: { type: String, trim: true, default: "" },
    },

    departureDate: {
      type: Date,
      required: true,
    },

    departureTime: {
      type: String,
      required: true,
      trim: true,
    },

    arrivalTime: {
      type: String,
      required: true,
      trim: true,
    },

    arrivalDate: {
      type: Date,
      default: null,
    },

    travelClass: {
      type: String,
      enum: ["Economy"],
      default: "Economy",
    },

    flightType: {
      type: String,
      enum: ["Direct", "Transit"],
      default: "Direct",
    },

    transitAirports: {
      type: [String],
      default: [],
    },
    currency: { type: String, uppercase: true, trim: true, default: "INR", required: true },

    adultFare: {
      type: Number,
      required: true,
      min: 0,
    },

    childFare: {
      type: Number,
      min: 0,
      default: null,
    },

    infantFare: {
      type: Number,
      min: 0,
      default: null,
    },

    checkInBaggage: {
      type: String,
      required: true,
      trim: true,
      default: "30 KG",
    },

    cabinBaggage: {
      type: String,
      required: true,
      trim: true,
      default: "7 KG",
    },

    availableSeats: {
      type: Number,
      required: true,
      min: 0,
      default: 1,
    },

    offerStatus: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },

    description: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

flightOfferSchema.index({
  "fromAirport.code": 1,
  "toAirport.code": 1,
  departureDate: 1,
  offerStatus: 1,
});

module.exports = mongoose.model("FlightOffer", flightOfferSchema);