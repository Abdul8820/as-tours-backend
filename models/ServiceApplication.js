const mongoose = require("mongoose");

const serviceApplicationSchema = new mongoose.Schema({
  applicationNumber: { type: String, unique: true, index: true },
  serviceKey: { type: String, required: true, enum: ["hotels", "visa", "holidays", "umrah", "gamca", "passport", "pcc", "baggage", "extra-baggage", "web-checkin", "taxi", "taxi-partners"] },
  serviceName: { type: String, required: true, trim: true },
  customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true, index: true },
  customerName: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  mobile: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  details: { type: String, required: true, trim: true, maxlength: 5000 },
  destinationCountry: { type: String, default: "", trim: true },
  departureDate: { type: Date, default: null },
  returnDate: { type: Date, default: null },
  travelDate: { type: Date, default: null },
  passengers: { type: Number, default: 1, min: 1, max: 20 },
  formData: { type: mongoose.Schema.Types.Mixed, default: {} },
  documents: [{ originalName: String, fileName: String, mimeType: String, size: Number, path: String }],
  status: { type: String, enum: ["submitted", "under_review", "need_documents", "approved", "rejected", "completed"], default: "submitted", index: true },
  adminRemarks: { type: String, default: "", trim: true, maxlength: 3000 },
  statusHistory: [{ status: String, remarks: String, changedBy: String, changedAt: { type: Date, default: Date.now } }]
}, { timestamps: true });

serviceApplicationSchema.pre("validate", function () {
  if (!this.applicationNumber) {
    this.applicationNumber = `AS-${Date.now()
      .toString()
      .slice(-8)}-${Math.floor(1000 + Math.random() * 9000)}`;
  }
});

module.exports = mongoose.models.ServiceApplication || mongoose.model("ServiceApplication", serviceApplicationSchema);