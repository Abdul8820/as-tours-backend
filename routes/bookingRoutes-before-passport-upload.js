
const express = require("express");
const router = express.Router();

const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const Booking = require("../models/Booking");
const EmailOTP = require("../models/EmailOTP");
const adminAuth = require("../middleware/adminAuth");
const { sendOTPEmail } = require("../config/email");

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

router.post("/", verifyCustomerToken, async (req, res) => {
  try {
    const {
      flight,
      passengers,
      adults = 0,
      children = 0,
      infants = 0,
      adultFare = 0,
      childFare = 0,
      infantFare = 0,
    } = req.body;

    const email = req.customerEmail;

    if (!flight) {
      return res.status(400).json({
        success: false,
        message: "Flight details are required",
      });
    }

    if (!Array.isArray(passengers) || passengers.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Passenger details are required",
      });
    }

    const adultCount = Number(adults);
    const childCount = Number(children);
    const infantCount = Number(infants);

    if (
      !Number.isInteger(adultCount) || adultCount < 0 ||
      !Number.isInteger(childCount) || childCount < 0 ||
      !Number.isInteger(infantCount) || infantCount < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid passenger counts",
      });
    }

    if (passengers.length !== adultCount + childCount + infantCount) {
      return res.status(400).json({
        success: false,
        message: "Passenger count does not match",
      });
    }

    const aFare = Number(adultFare);
    const cFare = Number(childFare);
    const iFare = Number(infantFare);

    if (
      ![aFare, cFare, iFare].every(
        fare => Number.isFinite(fare) && fare >= 0
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid fare details",
      });
    }

    const calculatedTotal =
      adultCount * aFare +
      childCount * cFare +
      infantCount * iFare;

    const booking = await Booking.create({
      customerEmail: email,
      flight,
      passengers,
      adults: adultCount,
      children: childCount,
      infants: infantCount,
      adultFare: aFare,
      childFare: cFare,
      infantFare: iFare,
      totalFare: calculatedTotal,
      bookingStatus: "Pending",
      paymentStatus: "Pending",
    });

    return res.status(201).json({
      success: true,
      message: "Booking submitted successfully",
      booking,
    });

  } catch (error) {
    console.error("Booking Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to submit booking",
    });
  }
});


// =====================================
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
