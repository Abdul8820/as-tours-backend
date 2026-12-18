
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const multer = require("multer");

const Booking = require("../models/Booking");
const Notification = require("../models/Notification");
const Customer = require("../models/Customer");
const FlightOffer = require("../models/FlightOffer");
const Currency = require("../models/Currency");
const EmailOTP = require("../models/EmailOTP");
const adminAuth = require("../middleware/adminAuth");
const { sendOTPEmail } = require("../config/email");
const { generateTicketPdf } = require("../utils/ticketPdf");
const { generateDuplicatePNR, deliverTicket } = require("../utils/ticketDelivery");
const {
  AIRPORT_TIMEZONES,
  getDepartureDateTime,
} = require("../utils/flightOfferSearch");

// =====================================
// PASSPORT UPLOAD
// =====================================

const PASSPORT_DIR = path.join(process.cwd(), "uploads", "passports");
fs.mkdirSync(PASSPORT_DIR, { recursive: true });

const passportStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, PASSPORT_DIR),
  filename: (req, file, cb) => {
    const extensions = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "application/pdf": ".pdf",
    };

    const ext = extensions[file.mimetype];

    if (!ext) {
      return cb(new Error("Only JPG, PNG and PDF files are allowed"));
    }

    cb(null, `${Date.now()}-${crypto.randomBytes(16).toString("hex")}${ext}`);
  },
});

const passportUpload = multer({
  storage: passportStorage,
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 9,
  },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "application/pdf"];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and PDF passport files are allowed"));
    }

    cb(null, true);
  },
});

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// =====================================
// CUSTOMER EMAIL TOKEN
// =====================================

function createOTPHash(email, otp) {
  return crypto
    .createHmac("sha256", process.env.OTP_SECRET)
    .update(`${email}:${otp}`)
    .digest("hex");
}

async function verifyCustomerToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Please sign in to your customer account.",
      });
    }

    const decoded = jwt.verify(
      authHeader.slice(7).trim(),
      process.env.JWT_SECRET
    );

    if (
      decoded.purpose !== "customer-account" ||
      !mongoose.Types.ObjectId.isValid(decoded.customerId)
    ) {
      return res.status(403).json({
        success: false,
        message: "Invalid customer session.",
      });
    }

    const customer = await Customer.findById(decoded.customerId);

    if (!customer || !customer.isActive) {
      return res.status(403).json({
        success: false,
        message: "Customer account not found or inactive.",
      });
    }

    req.customer = customer;
    req.customerId = customer._id;
    req.customerEmail = customer.isEmailVerified ? customer.email : null;
    req.customerMobile = customer.mobile || null;

    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Session expired. Please sign in again.",
    });
  }
}

async function getCustomerBookingFilter(customer) {
  const alternatives = [{ customerId: customer._id }];

  if (customer.isEmailVerified && customer.email) {
    const email = String(customer.email).trim().toLowerCase();
    const count = await Customer.countDocuments({
      email,
      isEmailVerified: true,
      isActive: true,
    });

    if (count === 1) {
      alternatives.push({ customerId: null, customerEmail: email });
    }
  }

  if (customer.isMobileVerified && customer.mobile) {
    const count = await Customer.countDocuments({
      mobile: customer.mobile,
      isMobileVerified: true,
      isActive: true,
    });

    if (count === 1) {
      alternatives.push({
        customerId: null,
        $or: [
          { customerPhone: customer.mobile },
          { customerWhatsApp: customer.mobile },
        ],
      });
    }
  }

  return { $or: alternatives };
}

// =====================================
// SEND EMAIL OTP
// POST /api/bookings/send-otp
// =====================================

router.post("/send-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!emailPattern.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Valid email address is required",
      });
    }

    if (!process.env.OTP_SECRET) {
      return res.status(500).json({
        success: false,
        message: "OTP_SECRET is missing in .env",
      });
    }

    const existing = await EmailOTP.findOne({ email });

    if (
      existing &&
      Date.now() - new Date(existing.createdAt).getTime() < 60000
    ) {
      return res.status(429).json({
        success: false,
        message: "Please wait 60 seconds before requesting another OTP",
      });
    }

    await EmailOTP.deleteMany({ email });

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = createOTPHash(email, otp);

    const expiryMinutes = Math.max(
      1,
      Number(process.env.OTP_EXPIRES_MINUTES || 5)
    );

    await EmailOTP.create({
      email,
      otpHash,
      expiresAt: new Date(Date.now() + expiryMinutes * 60000),
    });

    try {
      await sendOTPEmail(email, otp);
    } catch (mailError) {
      await EmailOTP.deleteMany({ email });
      console.error("Gmail OTP Error:", mailError.message);

      return res.status(500).json({
        success: false,
        message: "Email could not be sent. Check Gmail configuration.",
      });
    }

    return res.json({
      success: true,
      message: "OTP sent successfully",
    });
  } catch (error) {
    console.error("Send OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to send OTP",
    });
  }
});

// =====================================
// VERIFY EMAIL OTP
// POST /api/bookings/verify-otp
// =====================================

router.post("/verify-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const otp = String(req.body.otp || "").trim();

    if (!emailPattern.test(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Enter valid email and 6-digit OTP",
      });
    }

    if (!process.env.OTP_SECRET || !process.env.JWT_SECRET) {
      return res.status(500).json({
        success: false,
        message: "Authentication configuration is missing",
      });
    }

    const record = await EmailOTP.findOne({ email });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "OTP not found. Please request a new OTP.",
      });
    }

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "OTP not found. Please request a new OTP.",
      });
    }

    if (record.expiresAt <= new Date()) {
      await EmailOTP.deleteMany({ email });

      return res.status(400).json({
        success: false,
        message: "OTP expired. Please request a new OTP.",
      });
    }

    if (record.attempts >= 5) {
      await EmailOTP.deleteMany({ email });

      return res.status(429).json({
        success: false,
        message: "Too many attempts. Request a new OTP.",
      });
    }

    const submittedHash = createOTPHash(email, otp);

    const valid = crypto.timingSafeEqual(
      Buffer.from(submittedHash, "hex"),
      Buffer.from(record.otpHash, "hex")
    );

    if (!valid) {
      record.attempts += 1;
      await record.save();

      return res.status(400).json({
        success: false,
        message: "Incorrect OTP",
        attemptsRemaining: 5 - record.attempts,
      });
    }

    await EmailOTP.deleteMany({ email });

    const token = jwt.sign(
      {
        email,
        purpose: "customer-bookings",
      },
      process.env.JWT_SECRET,
      { expiresIn: "30m" }
    );

    return res.json({
      success: true,
      message: "Email verified successfully",
      email,
      token,
    });
  } catch (error) {
    console.error("Verify OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify OTP",
    });
  }
});

// =====================================
// CUSTOMER: SUBMIT BOOKING
// POST /api/bookings
// =====================================

router.post(
  "/",
  verifyCustomerToken,
  (req, res, next) => {
    passportUpload.array("passportDocuments", 9)(req, res, (err) => {
      if (err) {
        const message =
          err.code === "LIMIT_FILE_SIZE"
            ? "Passport file must be 8 MB or smaller"
            : err.code === "LIMIT_FILE_COUNT"
              ? "Maximum 9 passport documents allowed"
              : err.message || "Passport upload failed";

        return res.status(400).json({
          success: false,
          message,
        });
      }

      next();
    });
  },
  async (req, res) => {
    const files = req.files || [];

    const cleanupFiles = () => {
      for (const file of files) {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch (error) {
          console.error("Passport cleanup error:", error.message);
        }
      }
    };

      try {
    const requestedEmail = String(req.body.customerEmail || "")
        .trim()
        .toLowerCase();

      const email = req.customerEmail;

      if (requestedEmail && (!email || requestedEmail !== email)) {
        cleanupFiles();
        return res.status(403).json({
          success: false,
          message: "Booking email must match your verified account.",
        });
      }

      // Mobile number is mandatory, but mobile OTP verification is not required.
      const rawCustomerMobile = String(
        req.body.customerMobile || req.body.mobile || ""
      ).trim();

      const customerMobile = rawCustomerMobile.replace(/[^0-9]/g, "");

      if (customerMobile.length < 7 || customerMobile.length > 15) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Enter a valid mobile number (7 to 15 digits).",
        });
      }

      if (email && !emailPattern.test(email)) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Enter a valid customer email address.",
        });
      }

      const isLiveFlight = String(req.body.isLiveFlight || "").trim().toLowerCase() === "true";
      if (isLiveFlight) {
        let liveFlightData = {};
        try {
          liveFlightData = JSON.parse(String(req.body.liveFlight || "{}"));
        } catch {
          cleanupFiles();
          return res.status(400).json({ success: false, message: "Invalid live flight data." });
        }
        let livePassengers = [];
        try {
          livePassengers = JSON.parse(String(req.body.passengers || "[]"));
        } catch {
          cleanupFiles();
          return res.status(400).json({ success: false, message: "Invalid passengers data." });
        }
        const liveAdults = Math.max(1, Number(req.body.adults || 1));
        const liveChildren = Math.max(0, Number(req.body.children || 0));
        const liveInfants = Math.max(0, Number(req.body.infants || 0));
        const aoPayFareObj = Array.isArray(req.body.aoPayFlight?.fares) ? req.body.aoPayFlight.fares[0] || {} : {};
        const reqAdultFare = Number(req.body.adultFare || aoPayFareObj.adult_Fare || aoPayFareObj.total_Fare || 0);
        const reqTotalFare = Number(req.body.totalFare || aoPayFareObj.total_Fare || 0);
        const liveAdultFare = Number(liveFlightData.adultFare || reqAdultFare || 0);
        const liveChildFare = Number(liveFlightData.childFare || liveAdultFare);
        const liveInfantFare = Number(liveFlightData.infantFare || liveAdultFare);
        const computedLiveTotal = (liveAdults * liveAdultFare) + (liveChildren * liveChildFare) + (liveInfants * liveInfantFare);
        const liveTotalFare = Number((computedLiveTotal > 0 ? computedLiveTotal : reqTotalFare).toFixed(2));
        const customerMobile = String(req.body.customerMobile || livePassengers[0]?.mobile || "").trim();

        const liveBooking = await Booking.create({
          bookingSource: ["Website", "App", "WhatsApp", "Admin"].includes(req.body.bookingSource) ? req.body.bookingSource : "Website",
          customerId: req.customer._id,
          customerEmail: email,
          customerPhone: customerMobile,
          customerWhatsApp: customerMobile,
          flightOfferId: null,
          flight: {
            ...liveFlightData,
            isLiveFlight: true,
            provider: "AO_PAY",
            fromAirport: { code: liveFlightData.from || "" },
            toAirport: { code: liveFlightData.to || "" },
            departureDate: liveFlightData.date || "",
            returnDate: liveFlightData.returnDate || "",
            tripType: liveFlightData.tripType || "oneway",
          },
          passengers: livePassengers,
          adults: liveAdults,
          children: liveChildren,
          infants: liveInfants,
          adultFare: liveAdultFare,
          childFare: liveChildFare,
          infantFare: liveInfantFare,
          totalFare: liveTotalFare,
          paymentAmountINR: liveTotalFare,
          currency: String(req.body.displayCurrency || "INR").toUpperCase(),
          fareSnapshot: {
            originalCurrency: "INR",
            displayCurrency: String(req.body.displayCurrency || "INR").toUpperCase(),
            originalAdultFare: liveAdultFare,
            originalChildFare: liveChildFare,
            originalInfantFare: liveInfantFare,
            originalTotalFare: liveTotalFare,
            rateToINR: 1,
            displayRateToINR: 1,
            appliedRate: 1,
            capturedAt: new Date(),
          },
          bookingStatus: "Pending",
          paymentStatus: "Pending",
          pendingExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
        });
        cleanupFiles();
        return res.status(201).json({
          success: true,
          message: "Live flight booking created successfully.",
          booking: liveBooking,
        });
      }

      const flightOfferId = String(req.body.flightOfferId || "").trim();
      let offer = null;

      if (isLiveFlight) {
        const aoPayFlight = req.body.aoPayFlight || {};
        const firstSeg = Array.isArray(aoPayFlight.segments) ? aoPayFlight.segments[0] || {} : {};
        const fareObj = Array.isArray(aoPayFlight.fares) ? aoPayFlight.fares[0] || {} : {};
        offer = {
          _id: null,
          isLiveFlight: true,
          aoPaySearchKey: String(req.body.aoPaySearchKey || aoPayFlight.search_Key || ""),
          aoPayFlightKey: String(req.body.aoPayFlightKey || aoPayFlight.flight_Key || ""),
          airline: firstSeg.airline_Name || aoPayFlight.airline_Code || "AO Pay Live",
          flightNumber: aoPayFlight.flight_Numbers || firstSeg.flight_Number || "",
          origin: aoPayFlight.origin || firstSeg.origin || "",
          destination: aoPayFlight.destination || firstSeg.destination || "",
          departureDate: aoPayFlight.travelDate || firstSeg.departure_Date || "",
          fromAirport: { code: String(aoPayFlight.origin || firstSeg.origin || "").toUpperCase() },
          toAirport: { code: String(aoPayFlight.destination || firstSeg.destination || "").toUpperCase() },
          currency: fareObj.currency || "INR",
          adultFare: Number(fareObj.adult_Fare || fareObj.total_Fare || req.body.adultFare || 0),
          childFare: Number(fareObj.child_Fare || 0),
          infantFare: Number(fareObj.infant_Fare || 0),
          offerStatus: "Active",
          availableSeats: 9,
        };
      } else {
        if (!mongoose.Types.ObjectId.isValid(flightOfferId)) {
          cleanupFiles();
          return res.status(400).json({
            success: false,
            message: "Invalid flight offer ID",
          });
        }

        offer = await FlightOffer.findById(flightOfferId);
      }

      if (!offer) {
        cleanupFiles();
        return res.status(404).json({
          success: false,
          message: "Selected flight offer was not found",
        });
      }

      if (offer.offerStatus !== "Active") {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "This flight offer is no longer active",
        });
      }

      const departureTimezone = AIRPORT_TIMEZONES[
        String(offer.fromAirport?.code || "").toUpperCase()
      ];

      if (!departureTimezone) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Departure airport timezone is not configured",
        });
      }

      const departureDateTime = getDepartureDateTime(
        offer,
        departureTimezone
      );

      if (
        !departureDateTime ||
        Number.isNaN(new Date(departureDateTime).getTime()) ||
        new Date(departureDateTime) <= new Date()
      ) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "This flight has already departed or is no longer bookable",
        });
      }

      let passengers;

      try {
        passengers = JSON.parse(req.body.passengers || "null");
      } catch {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Invalid passenger data",
        });
      }

      if (
        !Array.isArray(passengers) ||
        passengers.length < 1 ||
        passengers.length > 9
      ) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Enter details for 1 to 9 passengers",
        });
      }

      const adults = Number(req.body.adults);
      const children = Number(req.body.children);
      const infants = Number(req.body.infants);

      if (
        ![adults, children, infants].every(Number.isInteger) ||
        adults < 0 ||
        children < 0 ||
        infants < 0 ||
        adults + children + infants !== passengers.length
      ) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Passenger counts do not match passenger details",
        });
      }

      const seatsRequired = adults + children;

      if (seatsRequired < 1) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "At least one adult or child passenger is required",
        });
      }

      let passportDocumentIndexes = [];

      try {
        passportDocumentIndexes = JSON.parse(
          req.body.passportDocumentIndexes || "[]"
        );
      } catch {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Invalid passport document mapping",
        });
      }

      if (
        !Array.isArray(passportDocumentIndexes) ||
        passportDocumentIndexes.length !== files.length ||
        passportDocumentIndexes.some(
          (index) =>
            !Number.isInteger(index) ||
            index < 0 ||
            index >= passengers.length
        ) ||
        new Set(passportDocumentIndexes).size !==
          passportDocumentIndexes.length
      ) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Invalid passport document mapping",
        });
      }

      const filesByPassenger = new Map(
        passportDocumentIndexes.map((passengerIndex, fileIndex) => [
          passengerIndex,
          files[fileIndex],
        ])
      );

      const originalCurrency = String(offer.currency || "INR").toUpperCase();
      const displayCurrency = String(req.body.displayCurrency || "INR").toUpperCase();
      const [sourceCurrency, targetCurrency] = await Promise.all([
        Currency.findOne({ code: originalCurrency, isActive: true }),
        Currency.findOne({ code: displayCurrency, isActive: true }),
      ]);
      if (!sourceCurrency || !targetCurrency ||
          !(sourceCurrency.rateToINR > 0) || !(targetCurrency.rateToINR > 0)) {
        cleanupFiles();
        return res.status(409).json({ success: false, message: "Exchange rate is unavailable for the selected currency. Please choose INR or contact support." });
      }
      const appliedRate = sourceCurrency.rateToINR / targetCurrency.rateToINR;
      const originalAdultFare = Number(offer.adultFare);
      const originalChildFare = Number(offer.childFare ?? 0);
      const originalInfantFare = Number(offer.infantFare ?? 0);
      const adultFare = Number((originalAdultFare * appliedRate).toFixed(2));
      const childFare = Number((originalChildFare * appliedRate).toFixed(2));
      const infantFare = Number((originalInfantFare * appliedRate).toFixed(2));

      const expectedTypes = [
        ...Array(adults).fill("Adult"),
        ...Array(children).fill("Child"),
        ...Array(infants).fill("Infant"),
      ];

      const now = new Date();

      const validDate = (value) => {
        if (!value) return false;
        const date = new Date(value);
        return !Number.isNaN(date.getTime());
      };

      for (let i = 0; i < passengers.length; i++) {
        const passenger = passengers[i];

        if (
          !passenger ||
          passenger.passengerType !== expectedTypes[i] ||
          !String(passenger.firstName || "").trim() ||
          !String(passenger.lastName || "").trim() ||
          !validDate(passenger.dob) ||
          !/^[A-Za-z0-9]{5,20}$/.test(
            String(passenger.passportNumber || "").trim()
          ) ||
          !validDate(passenger.passportIssueDate) ||
          !validDate(passenger.passportExpiryDate) ||
          new Date(passenger.dob) > now ||
          new Date(passenger.passportIssueDate) > now ||
          new Date(passenger.passportExpiryDate) <=
            new Date(passenger.passportIssueDate) ||
          new Date(passenger.passportExpiryDate) <= now
        ) {
          cleanupFiles();
          return res.status(400).json({
            success: false,
            message: `Passenger ${i + 1}: complete valid passport details are required`,
          });
        }

        const file = filesByPassenger.get(i);

        if (file) {
          const buffer = fs.readFileSync(file.path);
          const mime = file.mimetype;

          const isPdf =
            mime === "application/pdf" &&
            buffer.subarray(0, 5).toString() === "%PDF-";

          const isJpeg =
            mime === "image/jpeg" &&
            buffer[0] === 0xff &&
            buffer[1] === 0xd8 &&
            buffer[2] === 0xff;

          const isPng =
            mime === "image/png" &&
            buffer.subarray(0, 8).equals(
              Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
            );

          if (!isPdf && !isJpeg && !isPng) {
            cleanupFiles();
            return res.status(400).json({
              success: false,
              message: `Passenger ${i + 1}: invalid passport file format`,
            });
          }

          passenger.passportDocumentPath = path.relative(
            process.cwd(),
            file.path
          );
        } else {
          passenger.passportDocumentPath = null;
        }

        passenger.firstName = String(passenger.firstName).trim();
        passenger.lastName = String(passenger.lastName).trim();
        passenger.passportNumber = String(passenger.passportNumber)
          .toUpperCase()
          .trim();
      }

      if (
        !Number.isFinite(adultFare) ||
        !Number.isFinite(childFare) ||
        !Number.isFinite(infantFare) ||
        adultFare < 0 ||
        childFare < 0 ||
        infantFare < 0
      ) {
        cleanupFiles();
        return res.status(400).json({
          success: false,
          message: "Invalid flight fare",
        });
      }

      const totalFare = Number((
        adults * adultFare +
        children * childFare +
        infants * infantFare
      ).toFixed(2));
      // PhonePe collects INR. This amount is calculated and persisted by the server.
      const paymentAmountINR = Number((totalFare * Number(targetCurrency.rateToINR)).toFixed(2));
      if (!Number.isFinite(paymentAmountINR) || paymentAmountINR <= 0) {
        cleanupFiles();
        return res.status(400).json({ success: false, message: "Unable to calculate INR payment amount." });
      }

      // Reserve seats and create booking atomically.
      const session = await mongoose.startSession();
      let booking;

      try {
        await session.withTransaction(async () => {
          let updatedOffer = null;
          let flightSnapshot;

          if (isLiveFlight) {
            flightSnapshot = {
              ...offer,
              _id: null,
              isLiveFlight: true,
            };
          } else {
            updatedOffer = await FlightOffer.findOneAndUpdate(
              {
                _id: flightOfferId,
                offerStatus: "Active",
                availableSeats: { $gte: seatsRequired },
              },
              {
                $inc: {
                  availableSeats: -seatsRequired,
                },
              },
              {
                new: true,
                runValidators: true,
                session,
              }
            );

            if (!updatedOffer) {
              const seatError = new Error(
                "Not enough seats are available for this flight"
              );
              seatError.statusCode = 409;
              throw seatError;
            }

            flightSnapshot = updatedOffer.toObject();
          }

          const createdBookings = await Booking.create(
            [
              {
                bookingSource: ["Website", "App", "WhatsApp", "Admin"].includes(req.body.bookingSource) ? req.body.bookingSource : "Website",
                customerId: req.customer._id,
                customerEmail: email,
                customerPhone: customerMobile,
                customerWhatsApp: customerMobile,
                flightOfferId: isLiveFlight ? null : updatedOffer._id,
                flight: flightSnapshot,
                passengers,
                adults,
                children,
                infants,
                adultFare,
                childFare,
                infantFare,
                totalFare,
                paymentAmountINR,
                currency: displayCurrency,
                fareSnapshot: {
                  originalCurrency,
                  displayCurrency,
                  originalAdultFare,
                  originalChildFare,
                  originalInfantFare,
                  originalTotalFare: adults * originalAdultFare + children * originalChildFare + infants * originalInfantFare,
                  rateToINR: sourceCurrency.rateToINR,
                  displayRateToINR: targetCurrency.rateToINR,
                  appliedRate,
                  capturedAt: new Date(),
                },
                bookingStatus: "Pending",
                paymentStatus: "Pending",
                pendingExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
                seatsRestoredAt: null,
              },
            ],
            { session }
          );

          booking = createdBookings[0];
        });
      } finally {
        await session.endSession();
      }

      // Send Booking Created notification after the booking transaction commits.
      // Notification failure must never affect booking success.
      try {
        if (booking.customerId) {
          const existingNotification = await Notification.findOne({
            recipient: booking.customerId,
            type: "booking",
            "metadata.bookingId": String(booking._id),
            "metadata.event": "booking_created",
          }).select("_id");

          if (!existingNotification) {
            await Notification.create({
              recipient: booking.customerId,
              title: "Booking Received",
              message: `Your booking ${booking.bookingReference} has been received. Booking status: ${booking.bookingStatus}. Payment status: ${booking.paymentStatus}.`,
              type: "booking",
              metadata: {
                bookingId: String(booking._id),
                bookingReference: booking.bookingReference,
                event: "booking_created",
              },
            });
          }
        }
      } catch (notificationError) {
        console.error("Booking Created notification failed:", notificationError);
      }

      return res.status(201).json({
        success: true,
        message: "Booking submitted successfully",
        booking: {
          _id: booking._id,
          bookingReference: booking.bookingReference,
          currency: booking.currency,
          paymentAmountINR: booking.paymentAmountINR,
          initialPNR: booking.initialPNR,
          originalAirlinePNR: booking.originalAirlinePNR,
          customerEmail: booking.customerEmail,
          customerPhone: booking.customerPhone,
          customerWhatsApp: booking.customerWhatsApp,
          flightOfferId: booking.flightOfferId,
          flight: booking.flight,
          adults: booking.adults,
          children: booking.children,
          infants: booking.infants,
          adultFare: booking.adultFare,
          childFare: booking.childFare,
          infantFare: booking.infantFare,
          totalFare: booking.totalFare,
          bookingStatus: booking.bookingStatus,
          paymentStatus: booking.paymentStatus,
          pendingExpiresAt: booking.pendingExpiresAt,
          createdAt: booking.createdAt,
        },
      });

    } catch (error) {
      cleanupFiles();
      console.error("Booking Error:", error);

      return res.status(error.statusCode || 500).json({
        success: false,
        message:
          error.statusCode === 409
            ? error.message
            : "Unable to submit booking",
      });
    }
  }
);

// =====================================
// CUSTOMER: MY BOOKINGS
// GET /api/bookings/my-bookings
// =====================================

router.get("/my-bookings", verifyCustomerToken, async (req, res) => {
  try {
    const ownershipFilter = await getCustomerBookingFilter(req.customer);
    const bookings = await Booking.find(ownershipFilter)
      .select("-passengers.passportNumber -passengers.passportDocumentPath")
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      count: bookings.length,
      bookings,
    });
  } catch (error) {
    console.error("My Bookings Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to get bookings",
    });
  }
});

// =====================================
// ADMIN: GET ALL BOOKINGS
// =====================================

router.get("/", adminAuth, async (req, res) => {
  try {
    const bookings = await Booking.find()
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      count: bookings.length,
      bookings,
    });
  } catch (error) {
    console.error("Get Bookings Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to get bookings",
    });
  }
});

// =====================================
// ADMIN: VIEW / DOWNLOAD PASSPORT
// GET /api/bookings/:id/passengers/:passengerId/passport
// =====================================

router.get(
  "/:id/passengers/:passengerId/passport",
  adminAuth,
  async (req, res) => {
    try {
      const { id, passengerId } = req.params;

      if (
        !mongoose.isValidObjectId(id) ||
        !mongoose.isValidObjectId(passengerId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid booking or passenger ID",
        });
      }

      const booking = await Booking.findById(id);

      if (!booking) {
        return res.status(404).json({
          success: false,
          message: "Booking not found",
        });
      }

      const passenger = booking.passengers.id(passengerId);

      if (!passenger || !passenger.passportDocumentPath) {
        return res.status(404).json({
          success: false,
          message: "Passport document not found",
        });
      }

      const filePath = path.resolve(
        process.cwd(),
        passenger.passportDocumentPath
      );
      const relativePath = path.relative(PASSPORT_DIR, filePath);

      if (
        !relativePath ||
        relativePath.startsWith("..") ||
        path.isAbsolute(relativePath)
      ) {
        return res.status(403).json({
          success: false,
          message: "Invalid passport file location",
        });
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return res.status(404).json({
          success: false,
          message: "Passport file is missing from storage",
        });
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentTypes = {
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".pdf": "application/pdf",
      };

      if (!contentTypes[ext]) {
        return res.status(415).json({
          success: false,
          message: "Unsupported passport file type",
        });
      }

      const download = req.query.download === "1";
      const safeName = `passport-${booking.bookingReference || booking._id}-${passengerId}${ext}`;

      res.setHeader("Content-Type", contentTypes[ext]);
      res.setHeader(
        "Content-Disposition",
        `${download ? "attachment" : "inline"}; filename="${safeName}"`
      );
      res.setHeader("Cache-Control", "private, no-store");

      return res.sendFile(filePath, (error) => {
        if (error && !res.headersSent) {
          res.status(500).json({
            success: false,
            message: "Unable to send passport document",
          });
        }
      });
    } catch (error) {
      console.error("Admin Passport Access Error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to access passport document",
      });
    }
  }
);

// =====================================
// ADMIN: DOWNLOAD PDF TICKET
// GET /api/bookings/:id/ticket
// =====================================

router.get("/:id/ticket", adminAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await Booking.findById(id);

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (
      booking.bookingStatus !== "Confirmed" ||
      booking.paymentStatus !== "Paid" ||
      !booking.paymentVerifiedAt ||
      booking.paymentProvider !== "PhonePe" ||
      booking.paymentState !== "COMPLETED" ||
      !booking.paymentTransactionId ||
      booking.paymentReviewRequired === true
    ) {
      return res.status(403).json({
        success: false,
        message: "Ticket download is allowed only for confirmed bookings with verified PhonePe payment and no pending payment review.",
      });
    }

    if (!booking.ticketPdfPath) {
      return res.status(404).json({
        success: false,
        message: "PDF ticket has not been generated yet",
      });
    }

    const ticketDir = path.resolve(process.cwd(), "uploads", "tickets");
    const filePath = path.resolve(booking.ticketPdfPath);
    const relativePath = path.relative(ticketDir, filePath);

    if (
      !relativePath ||
      relativePath.startsWith("..") ||
      path.isAbsolute(relativePath)
    ) {
      return res.status(403).json({
        success: false,
        message: "Invalid ticket file location",
      });
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return res.status(404).json({
        success: false,
        message: "PDF ticket file is missing from storage",
      });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ticket-${booking.bookingReference || booking._id}.pdf"`
    );
    res.setHeader("Cache-Control", "private, no-store");

    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Unable to download PDF ticket",
        });
      }
    });
  } catch (error) {
    console.error("Admin Ticket Download Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to access PDF ticket",
    });
  }
});

// =====================================
// CUSTOMER: DOWNLOAD OWN PDF TICKET
// GET /api/bookings/:id/my-ticket
// =====================================

router.get("/:id/my-ticket", (req, res, next) => {
  // File downloads must use an Authorization header; never put JWTs in URLs.
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Please verify your email and sign in to download this ticket",
    });
  }
  return verifyCustomerToken(req, res, next);
}, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const ownershipFilter = await getCustomerBookingFilter(req.customer);
    const booking = await Booking.findOne({
      $and: [
        { _id: id },
        ownershipFilter,
      ],
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (
      booking.bookingStatus !== "Confirmed" ||
      booking.paymentStatus !== "Paid" ||
      !booking.paymentVerifiedAt ||
      booking.paymentProvider !== "PhonePe" ||
      booking.paymentReviewRequired === true
    ) {
      return res.status(403).json({
        success: false,
        message: "Ticket is available only after payment verification and booking confirmation",
      });
    }

    if (!booking.ticketPdfPath) {
      return res.status(404).json({
        success: false,
        message: "Ticket PDF is not available yet",
      });
    }

    const ticketDir = path.resolve(process.cwd(), "uploads", "tickets");
    const filePath = path.resolve(booking.ticketPdfPath);
    const relativePath = path.relative(ticketDir, filePath);

    if (
      !relativePath ||
      relativePath.startsWith("..") ||
      path.isAbsolute(relativePath)
    ) {
      return res.status(403).json({
        success: false,
        message: "Invalid ticket file location",
      });
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return res.status(404).json({
        success: false,
        message: "Ticket PDF file is missing",
      });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ticket-${booking.bookingReference || booking._id}.pdf"`
    );
    res.setHeader("Cache-Control", "private, no-store");

    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Unable to download ticket",
        });
      }
    });
  } catch (error) {
    console.error("Customer Ticket Download Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to access ticket",
    });
  }
});

// =====================================
// ADMIN: GET SINGLE BOOKING
// =====================================

router.get("/:id", adminAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await Booking.findById(req.params.id);

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    return res.json({
      success: true,
      booking,
    });
  } catch (error) {
    console.error("Get Single Booking Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to get booking",
    });
  }
});

// =====================================
// ADMIN: UPDATE BOOKING STATUS
// =====================================

router.patch("/:id/status", adminAuth, async (req, res) => {
  let session;

  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const { bookingStatus } = req.body;
    const allowedStatuses = ["Pending", "Confirmed", "Cancelled"];

    if (!allowedStatuses.includes(bookingStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking status",
      });
    }

    session = await mongoose.startSession();

    let booking;
    let seatsRestored = false;
    let previousBookingStatus = null;

    await session.withTransaction(async () => {
      const existingBooking = await Booking.findById(req.params.id)
        .session(session);

      if (!existingBooking) {
        const error = new Error("Booking not found");
        error.statusCode = 404;
        throw error;
      }

      previousBookingStatus = existingBooking.bookingStatus;

      if (existingBooking.bookingStatus === "Cancelled") {
        const error = new Error("This booking is already cancelled");
        error.statusCode = 400;
        throw error;
      }

      if (
        existingBooking.bookingStatus === "Confirmed" &&
        bookingStatus === "Pending"
      ) {
        const error = new Error(
          "Confirmed booking cannot be changed back to Pending"
        );
        error.statusCode = 400;
        throw error;
      }

      if (bookingStatus === "Cancelled") {
        if (
          existingBooking.paymentStatus === "Paid" ||
          existingBooking.paymentVerifiedAt
        ) {
          const error = new Error(
            "This booking has a verified payment. Complete the refund process before cancelling it."
          );
          error.statusCode = 409;
          throw error;
        }

        const seatsToRestore =
          Number(existingBooking.adults || 0) +
          Number(existingBooking.children || 0);

        const updatedBooking = await Booking.findOneAndUpdate(
          {
            _id: existingBooking._id,
            bookingStatus: existingBooking.bookingStatus,
            seatsRestoredAt: null,
          },
          {
            $set: {
              bookingStatus: "Cancelled",
              pendingExpiresAt: null,
              seatsRestoredAt: new Date(),
            },
          },
          {
            new: true,
            runValidators: true,
            session,
          }
        );

        if (!updatedBooking) {
          const error = new Error(
            "Booking status was already changed. Refresh and try again."
          );
          error.statusCode = 409;
          throw error;
        }

        if (seatsToRestore > 0) {
          if (!existingBooking.flightOfferId) {
            throw new Error(
              "Flight offer ID is missing. Cancellation transaction aborted to protect seat inventory."
            );
          }

          const restoreResult = await FlightOffer.updateOne(
            { _id: existingBooking.flightOfferId },
            {
              $inc: {
                availableSeats: seatsToRestore,
              },
            },
            { session }
          );

          if (restoreResult.matchedCount === 0) {
            throw new Error(
              `Flight offer ${existingBooking.flightOfferId} not found. Cancellation transaction aborted to protect seat inventory.`
            );
          }
        }

        booking = updatedBooking;
        seatsRestored = true;
        return;
      }

      if (bookingStatus === "Confirmed") {
        if (
          existingBooking.paymentStatus !== "Paid" ||
          !existingBooking.paymentVerifiedAt ||
          existingBooking.paymentProvider !== "PhonePe" ||
          existingBooking.paymentState !== "COMPLETED" ||
          !existingBooking.paymentTransactionId ||
          existingBooking.paymentReviewRequired === true
        ) {
          const error = new Error(
            "Booking can be confirmed only after verified PhonePe payment and completion of any payment review."
          );
          error.statusCode = 403;
          throw error;
        }
      }

      const updateData = {
        bookingStatus,
      };

      if (bookingStatus === "Confirmed") {
        updateData.pendingExpiresAt = null;
      }

      booking = await Booking.findOneAndUpdate(
        {
          _id: existingBooking._id,
          bookingStatus: existingBooking.bookingStatus,
        },
        {
          $set: updateData,
        },
        {
          new: true,
          runValidators: true,
          session,
        }
      );

      if (!booking) {
        const error = new Error(
          "Booking status was already changed. Refresh and try again."
        );
        error.statusCode = 409;
        throw error;
      }
    });

    // Generate PDF ticket only on first transition to Confirmed.
    if (bookingStatus === "Confirmed" && !booking.ticketPdfPath) {
      try {
        const pdfPath = await generateTicketPdf(booking);
        booking.ticketPdfPath = pdfPath;
        booking.ticketPdfGeneratedAt = new Date();
        await booking.save();
        console.log("Booking PDF ticket generated:", pdfPath);

      } catch (pdfError) {
        console.error("Booking PDF generation failed:", pdfError);
      }
    }

    // Retry Ticket Ready notification whenever a confirmed booking has a saved PDF.
    // This does not regenerate the PDF or resend Email/WhatsApp.
    if (
      bookingStatus === "Confirmed" &&
      booking.ticketPdfPath &&
      booking.customerId
    ) {
      try {
        const existingNotification = await Notification.findOne({
          recipient: booking.customerId,
          type: "ticket",
          "metadata.bookingId": String(booking._id),
          "metadata.event": "ticket_ready",
        }).select("_id");

        if (!existingNotification) {
          await Notification.create({
            recipient: booking.customerId,
            title: "Ticket Ready",
            message: `Your provisional ticket for booking ${booking.bookingReference} is ready.`,
            type: "ticket",
            metadata: {
              bookingId: String(booking._id),
              bookingReference: booking.bookingReference,
              event: "ticket_ready",
            },
          });
        }
      } catch (notificationError) {
        console.error("Ticket Ready notification failed:", notificationError);
      }
    }

    // Notify customer only after a real booking status transition.
    // Notification errors must never affect the booking status update.
    try {
      if (
        booking.customerId &&
        previousBookingStatus !== bookingStatus &&
        ["Confirmed", "Cancelled"].includes(bookingStatus)
      ) {
        const event = bookingStatus === "Confirmed"
          ? "booking_confirmed"
          : "booking_cancelled";

        const existingNotification = await Notification.findOne({
          recipient: booking.customerId,
          type: bookingStatus === "Cancelled" ? "cancellation" : "booking",
          "metadata.bookingId": String(booking._id),
          "metadata.event": event,
        }).select("_id");

        if (!existingNotification) {
          await Notification.create({
            recipient: booking.customerId,
            title: bookingStatus === "Confirmed"
              ? "Booking Confirmed"
              : "Booking Cancelled",
            message: bookingStatus === "Confirmed"
              ? `Your booking ${booking.bookingReference} has been confirmed.`
              : `Your booking ${booking.bookingReference} has been cancelled.`,
            type: bookingStatus === "Cancelled" ? "cancellation" : "booking",
            metadata: {
              bookingId: String(booking._id),
              bookingReference: booking.bookingReference,
              event,
            },
          });
        }
      }
    } catch (notificationError) {
      console.error("Booking status notification failed:", notificationError);
    }

    return res.json({
      success: true,
      message:
        bookingStatus === "Cancelled"
          ? "Booking cancelled and seats restored successfully"
          : "Booking status updated successfully",
      seatsRestored,
      booking,
    });
  } catch (error) {
    console.error("Update Booking Error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message:
        error.statusCode
          ? error.message
          : "Unable to update booking status",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
});

// =====================================
// ADMIN: UPDATE PAYMENT STATUS
// =====================================

router.patch("/:id/payment-status", adminAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const { paymentStatus } = req.body;
    const allowedStatuses = ["Pending", "Failed"];

    if (paymentStatus === "Paid") {
      return res.status(403).json({
        success: false,
        message: "Manual payment marking as Paid is disabled. Verify payment through the approved payment workflow.",
      });
    }

    if (!allowedStatuses.includes(paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment status",
      });
    }

    const booking = await Booking.findById(req.params.id);
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    if (booking.paymentStatus === "Paid" && booking.paymentVerifiedAt) {
      return res.status(403).json({
        success: false,
        message: "A gateway-verified payment record cannot be manually changed.",
      });
    }

    booking.paymentStatus = paymentStatus;
    // Admin may flag a payment as Pending/Failed, but cannot create gateway verification.
    await booking.save();

    return res.json({
      success: true,
      message: "Payment status updated successfully",
      booking,
    });
  } catch (error) {
    console.error("Update Payment Status Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update payment status",
    });
  }
});


// Customer-side payment completion is disabled. Only verified PhonePe callbacks/status may mark Paid.
router.post("/:id/complete-payment", async (req, res) => {
  return res.status(410).json({
    success: false,
    message: "Direct payment completion is disabled. Complete payment through PhonePe checkout."
  });
});

// STAGE 2: ADMIN ISSUE ORIGINAL AIRLINE PNR (Final E-Ticket + Auto Email & WhatsApp)
router.patch("/:id/original-pnr", adminAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid booking ID" });
    }
    const rawPnr = String(req.body.originalAirlinePNR || req.body.pnr || "").trim().toUpperCase();
    if (!rawPnr || rawPnr.length < 4) {
      return res.status(400).json({ success: false, message: "Enter a valid Original Airline PNR (min 4 chars)" });
    }
    const booking = await Booking.findById(req.params.id);
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }
    if (booking.bookingStatus === "Cancelled") {
      return res.status(400).json({ success: false, message: "Cannot issue PNR for cancelled booking" });
    }
    if (
      booking.paymentStatus !== "Paid" ||
      !booking.paymentVerifiedAt ||
      booking.paymentProvider !== "PhonePe" ||
      booking.paymentState !== "COMPLETED" ||
      !booking.paymentTransactionId ||
      booking.paymentReviewRequired === true
    ) {
      return res.status(403).json({
        success: false,
        message: "Payment must be verified by the payment provider before issuing an airline PNR.",
      });
    }

    booking.originalAirlinePNR = rawPnr;
    booking.bookingStatus = "Confirmed";
    booking.pendingExpiresAt = null;

    await booking.save();
    const delivery = await deliverTicket(booking, 2);

    // Notify only after the final PDF has been generated and saved.
    // Email/WhatsApp delivery results do not control this in-app notification.
    try {
      if (delivery.pdfGenerated && booking.ticketPdfPath && booking.customerId) {
        const existingNotification = await Notification.findOne({
          recipient: booking.customerId,
          type: "ticket",
          "metadata.bookingId": String(booking._id),
          "metadata.event": "final_ticket_issued",
        }).select("_id");

        if (!existingNotification) {
          await Notification.create({
            recipient: booking.customerId,
            title: "Final E-Ticket Issued",
            message: `Your final airline e-ticket for booking ${booking.bookingReference} is ready. Original Airline PNR: ${booking.originalAirlinePNR}.`,
            type: "ticket",
            metadata: {
              bookingId: String(booking._id),
              bookingReference: booking.bookingReference,
              event: "final_ticket_issued",
            },
          });
        }
      }
    } catch (notificationError) {
      console.error("Final E-Ticket notification failed:", notificationError);
    }

    return res.json({
      success: true,
      message: "Original Airline PNR saved. Final E-Ticket sent to Email & WhatsApp.",
      delivery,
      booking,
    });
  } catch (error) {
    console.error("Original PNR Error:", error);
    return res.status(500).json({ success: false, message: "Unable to issue Original Airline PNR" });
  }
});



// Retry only the in-app Final E-Ticket notification.
// This endpoint must never regenerate PDFs or send Email/WhatsApp.
router.patch("/:id/retry-final-ticket-notification", adminAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid booking ID" });
    }

    const booking = await Booking.findById(req.params.id);

    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    if (
      booking.bookingStatus === "Cancelled" ||
      booking.bookingStatus !== "Confirmed" ||
      booking.paymentStatus !== "Paid" ||
      !booking.paymentVerifiedAt ||
      booking.paymentProvider !== "PhonePe" ||
      booking.paymentState !== "COMPLETED" ||
      !booking.paymentTransactionId ||
      booking.paymentReviewRequired === true ||
      !booking.originalAirlinePNR ||
      !booking.ticketPdfPath ||
      !booking.stage2DeliveredAt ||
      !booking.customerId
    ) {
      return res.status(409).json({
        success: false,
        message: "Final ticket must be issued and delivered successfully before notification retry.",
      });
    }

    const existingNotification = await Notification.findOne({
      recipient: booking.customerId,
      type: "ticket",
      "metadata.bookingId": String(booking._id),
      "metadata.event": "final_ticket_issued",
    }).select("_id");

    if (existingNotification) {
      return res.json({
        success: true,
        alreadyExists: true,
        message: "Customer already has the Final E-Ticket notification.",
      });
    }

    await Notification.create({
      recipient: booking.customerId,
      title: "Final E-Ticket Issued",
      message: `Your final airline e-ticket for booking ${booking.bookingReference} is ready. Original Airline PNR: ${booking.originalAirlinePNR}.`,
      type: "ticket",
      metadata: {
        bookingId: String(booking._id),
        bookingReference: booking.bookingReference,
        event: "final_ticket_issued",
      },
    });

    return res.json({
      success: true,
      alreadyExists: false,
      message: "Final E-Ticket notification sent to customer inbox.",
    });
  } catch (error) {
    console.error("Final ticket notification retry failed:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to retry Final E-Ticket notification.",
    });
  }
});


module.exports = router;