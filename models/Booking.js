
const mongoose = require("mongoose");
const crypto = require("crypto");

const passengerSchema = new mongoose.Schema(
  {
    passengerType: {
      type: String,
      enum: ["Adult", "Child", "Infant"],
      required: true,
    },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    dob: { type: Date, required: true },
    passportNumber: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    passportIssueDate: { type: Date, required: true },
    passportExpiryDate: { type: Date, required: true },
    passportDocumentPath: { type: String, default: null },
  },
  { _id: true }
);

const bookingSchema = new mongoose.Schema(
  {
    bookingReference: { type: String, unique: true, index: true },

    bookingSource: {
      type: String,
      enum: ["Website", "App", "WhatsApp", "Admin"],
      default: "Website",
    },

    // Customer account ownership
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },

    customerEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },

    customerWhatsApp: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },

    customerPhone: {
      type: String,
      trim: true,
      default: null,
    },

    flightOfferId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FlightOffer",
      default: null,
    },

    flight: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },

    passengers: {
      type: [passengerSchema],
      required: true,
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
      },
    },

    adults: { type: Number, default: 0, min: 0 },
    children: { type: Number, default: 0, min: 0 },
    infants: { type: Number, default: 0, min: 0 },

    adultFare: { type: Number, required: true, min: 0 },
    childFare: { type: Number, required: true, min: 0 },
    infantFare: { type: Number, required: true, min: 0 },
    totalFare: { type: Number, required: true, min: 0 },

    currency: { type: String, default: "INR" },
    fareSnapshot: {
      originalCurrency: { type: String, default: "INR" },
      displayCurrency: { type: String, default: "INR" },
      originalAdultFare: { type: Number, default: 0 },
      originalChildFare: { type: Number, default: 0 },
      originalInfantFare: { type: Number, default: 0 },
      originalTotalFare: { type: Number, default: 0 },
      rateToINR: { type: Number, default: 1 },
      displayRateToINR: { type: Number, default: 1 },
      appliedRate: { type: Number, default: 1 },
      capturedAt: { type: Date, default: Date.now },
    },

    bookingStatus: {
      type: String,
      enum: ["Pending", "Confirmed", "Cancelled"],
      default: "Pending",
    },

    // Pending booking automatic expiry: 30 minutes
    pendingExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },

    // Prevent restoring the same seats more than once
    seatsRestoredAt: {
      type: Date,
      default: null,
    },

    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Failed"],
      default: "Pending",
    },

    paymentProvider: { type: String, default: null },
    paymentOrderId: { type: String, default: null, index: true },
    paymentCheckoutUrl: { type: String, default: null },
    paymentAmountINR: { type: Number, default: null, min: 0 },
    paymentState: { type: String, default: "PENDING" },
    latePaymentAt: { type: Date, default: null },
    paymentReviewRequired: { type: Boolean, default: false },
    paymentTransactionId: { type: String, default: null },
    paymentReference: { type: String, default: null },
    paymentAmount: { type: Number, default: 0 },
    paymentVerifiedAt: { type: Date, default: null },

    // Atomic PhonePe order creation lock
    paymentOrderLockToken: { type: String, default: null },
    paymentOrderLockUntil: { type: Date, default: null },
    paymentOrderLockStartedAt: { type: Date, default: null },

    initialPNR: { type: String, default: null, trim: true, uppercase: true },
    originalAirlinePNR: { type: String, default: null, trim: true, uppercase: true },
    ticketPdfPath: { type: String, default: null },
    ticketPdfGeneratedAt: { type: Date, default: null },
    ticketSentOnWhatsApp: { type: Boolean, default: false },
    ticketSentOnEmail: { type: Boolean, default: false },
    stage1DeliveredAt: { type: Date, default: null },
    stage2DeliveredAt: { type: Date, default: null },
  },
  { timestamps: true }
);

bookingSchema.pre("validate", function () {
  if (!this.bookingReference) {
    this.bookingReference =
      "AS" +
      Date.now() +
      crypto.randomBytes(4).toString("hex").toUpperCase();
  }
});

module.exports =
  mongoose.models.Booking ||
  mongoose.model("Booking", bookingSchema);
