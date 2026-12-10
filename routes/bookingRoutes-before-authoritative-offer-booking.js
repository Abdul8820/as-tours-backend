
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();

const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const Booking = require("../models/Booking");
const FlightOffer = require("../models/FlightOffer");
const EmailOTP = require("../models/EmailOTP");
const adminAuth = require("../middleware/adminAuth");
const { sendOTPEmail } = require("../config/email");

const fs = require("fs");
const path = require("path");
const multer = require("multer");

const PASSPORT_DIR = path.join(process.cwd(), "uploads", "passports");
fs.mkdirSync(PASSPORT_DIR, { recursive: true });

const passportStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, PASSPORT_DIR),
  filename: (req, file, cb) => {
    const ext = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "application/pdf": ".pdf"
    }[file.mimetype];

    if (!ext) return cb(new Error("Only JPG, PNG and PDF files are allowed"));

    cb(null, `${Date.now()}-${crypto.randomBytes(16).toString("hex")}${ext}`);
  }
});

const passportUpload = multer({
  storage: passportStorage,
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 9
  },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and PDF passport files are allowed"));
    }
    cb(null, true);
  }
});


const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const KUWAIT_OFFSET_HOURS = 3;

function getKuwaitDateRange(dateString) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateString)) return null;
  const [year, month, day] = dateString.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
  const start = new Date(Date.UTC(year, month - 1, day) - KUWAIT_OFFSET_HOURS * 60 * 60 * 1000);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

function getKuwaitExpiryEnd(expiryValue) {
  if (!expiryValue) return null;
  const expiry = new Date(expiryValue);
  if (Number.isNaN(expiry.getTime())) return new Date(0);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuwait", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(expiry);
  const values = {};
  parts.forEach(part => { values[part.type] = part.value; });
  const range = getKuwaitDateRange(`${values.year}-${values.month}-${values.day}`);
  return range ? new Date(range.end.getTime() - 1) : new Date(0);
}


function createOTPHash(email, otp) {
  return crypto
    .createHmac("sha256", process.env.OTP_SECRET)
    .update(`${email}:${otp}`)
    .digest("hex");
}

function verifyCustomerToken(req, res, next) {
  const authHeader = req.headers.authorization || "";

  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Please verify your email first",
    });
  }

  try {
    const decoded = jwt.verify(
      authHeader.slice(7),
      process.env.JWT_SECRET
    );

    if (
      decoded.purpose !== "customer-bookings" ||
      !decoded.email
    ) {
      return res.status(403).json({
        success: false,
        message: "Invalid customer session",
      });
    }

    req.customerEmail = decoded.email;
    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Session expired. Please verify your email again.",
    });
  }
}


// =====================================
// CUSTOMER: SEND EMAIL OTP
// POST /api/bookings/send-otp
// =====================================

router.post("/send-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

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
      expiresAt: new Date(Date.now() + expiryMinutes * 60 * 1000),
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
// CUSTOMER: VERIFY EMAIL OTP
// POST /api/bookings/verify-otp
// =====================================

router.post("/verify-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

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
// CUSTOMER: SUBMIT NEW BOOKING
// POST /api/bookings
// Requires verified email token
// =====================================


router.post("/", verifyCustomerToken, (req, res, next) => {
  passportUpload.array("passportDocuments", 9)(req, res, (err) => {
    if (err) {
      const message = err.code === "LIMIT_FILE_SIZE"
        ? "Passport file must be 8 MB or smaller"
        : err.code === "LIMIT_FILE_COUNT"
          ? "Maximum 9 passport documents allowed"
          : err.message || "Passport upload failed";

      return res.status(400).json({ success: false, message });
    }
    next();
  });
}, async (req, res) => {
  const files = req.files || [];

  const cleanup = () => {
    for (const file of files) {
      try {
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      } catch (e) {
        console.error("Passport cleanup error:", e.message);
      }
    }
  };

  try {
    let flight;
    let passengers;

    try {
      flight = JSON.parse(req.body.flight || "null");
      passengers = JSON.parse(req.body.passengers || "null");
    } catch {
      cleanup();
      return res.status(400).json({
        success: false,
        message: "Invalid flight or passenger data"
      });
    }

    if (!flight || typeof flight !== "object" ||
        !Array.isArray(passengers) || passengers.length < 1 || passengers.length > 9) {
      cleanup();
      return res.status(400).json({
        success: false,
        message: "Valid flight and passenger details are required"
      });
    }

    const adults = Number(req.body.adults);
    const children = Number(req.body.children);
    const infants = Number(req.body.infants);

    if (![adults, children, infants].every(Number.isInteger) ||
        adults < 0 || children < 0 || infants < 0 ||
        adults + children + infants !== passengers.length) {
      cleanup();
      return res.status(400).json({
        success: false,
        message: "Passenger counts do not match passenger details"
      });
    }

    if (files.length !== passengers.length) {
      cleanup();
      return res.status(400).json({
        success: false,
        message: "Upload one passport document for every passenger"
      });
    }

    const adultFare = Number(req.body.adultFare);
    const childFare = Number(req.body.childFare);
    const infantFare = Number(req.body.infantFare);

    if (![adultFare, childFare, infantFare].every(
      fare => Number.isFinite(fare) && fare >= 0
    )) {
      cleanup();
      return res.status(400).json({
        success: false,
        message: "Invalid fare details"
      });
    }

    const expectedTypes = [
      ...Array(adults).fill("Adult"),
      ...Array(children).fill("Child"),
      ...Array(infants).fill("Infant")
    ];

    const validDate = value => {
      const date = new Date(value);
      return Boolean(value) && !Number.isNaN(date.getTime());
    };

    for (let i = 0; i < passengers.length; i++) {
      const passenger = passengers[i];

      if (!passenger ||
          passenger.passengerType !== expectedTypes[i] ||
          !String(passenger.firstName || "").trim() ||
          !String(passenger.lastName || "").trim() ||
          !validDate(passenger.dob) ||
          !/^[A-Za-z0-9]{5,20}$/.test(String(passenger.passportNumber || "")) ||
          !validDate(passenger.passportIssueDate) ||
          !validDate(passenger.passportExpiryDate) ||
          new Date(passenger.dob) > new Date() ||
          new Date(passenger.passportExpiryDate) <= new Date(passenger.passportIssueDate) ||
          new Date(passenger.passportExpiryDate) <= new Date()) {
        cleanup();
        return res.status(400).json({
          success: false,
          message: `Passenger ${i + 1}: complete valid passport details are required`
        });
      }

      const buffer = fs.readFileSync(files[i].path);
      const mime = files[i].mimetype;

      const isPdf = mime === "application/pdf" &&
        buffer.subarray(0, 5).toString() === "%PDF-";
      const isJpeg = mime === "image/jpeg" &&
        buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
      const isPng = mime === "image/png" &&
        buffer.subarray(0, 8).equals(
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        );

      if (!isPdf && !isJpeg && !isPng) {
        cleanup();
        return res.status(400).json({
          success: false,
          message: `Passenger ${i + 1}: invalid passport file format`
        });
      }

      passenger.firstName = String(passenger.firstName).trim();
      passenger.lastName = String(passenger.lastName).trim();
      passenger.passportNumber = String(passenger.passportNumber).toUpperCase().trim();
      passenger.passportDocumentPath = path.relative(process.cwd(), files[i].path);
    }

    const totalFare =
      adults * adultFare +
      children * childFare +
      infants * infantFare;

    const booking = await Booking.create({
      bookingSource: "Website",
      customerEmail: req.customerEmail,
      flight,
      passengers,
      adults,
      children,
      infants,
      adultFare,
      childFare,
      infantFare,
      totalFare,
      currency: "INR",
      bookingStatus: "Pending",
      paymentStatus: "Pending"
    });

    return res.status(201).json({
      success: true,
      message: "Booking submitted successfully",
      booking: {
        bookingReference: booking.bookingReference,
        customerEmail: booking.customerEmail,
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
        createdAt: booking.createdAt
      }
    });

  } catch (error) {
    cleanup();
    console.error("Booking Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to submit booking"
    });
  }
});

// CUSTOMER: MY BOOKINGS
// GET /api/bookings/my-bookings
// =====================================

router.get("/my-bookings", verifyCustomerToken, async (req, res) => {
  try {
    const bookings = await Booking.find({
      customerEmail: req.customerEmail,
    })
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
// ADMIN: GET SINGLE BOOKING
// =====================================

router.get("/:id", adminAuth, async (req, res) => {
  try {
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
  try {
    const { bookingStatus } = req.body;

    const allowedStatuses = [
      "Pending",
      "Confirmed",
      "Cancelled",
    ];

    if (!allowedStatuses.includes(bookingStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking status",
      });
    }

    const booking = await Booking.findByIdAndUpdate(
      req.params.id,
      { bookingStatus },
      { new: true, runValidators: true }
    );

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    return res.json({
      success: true,
      message: "Booking status updated successfully",
      booking,
    });

  } catch (error) {
    console.error("Update Booking Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update booking status",
    });
  }
});

module.exports = router;
