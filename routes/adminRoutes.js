
const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const Admin = require("../models/Admin");

const ADMIN_EMAIL = "astravels49@gmail.com";

// Gmail transporter
function getTransporter() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) {
    throw new Error("Gmail SMTP settings missing in .env");
  }

  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_APP_PASSWORD
    }
  });
}

// ADMIN LOGIN
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required"
      });
    }

    const admin = await Admin.findOne({
      email: email.toLowerCase().trim()
    }).select("+password");

    if (!admin || !admin.isActive) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    const isMatch = await bcrypt.compare(password, admin.password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    const token = jwt.sign(
      { id: admin._id, role: admin.role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    return res.json({
      success: true,
      message: "Admin login successful",
      token,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role
      }
    });

  } catch (error) {
    console.error("Admin login:", error);
    return res.status(500).json({
      success: false,
      message: "Admin login failed"
    });
  }
});

// SEND OTP
router.post("/forgot-password/send-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").toLowerCase().trim();

    if (email !== ADMIN_EMAIL) {
      return res.status(400).json({
        success: false,
        message: "Invalid admin email"
      });
    }

    const admin = await Admin.findOne({
      email: ADMIN_EMAIL,
      isActive: true
    });

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin account not found with this email"
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();

    admin.resetOtpHash = crypto
      .createHash("sha256")
      .update(otp)
      .digest("hex");

    admin.resetOtpExpires = new Date(Date.now() + 5 * 60 * 1000);
    admin.resetOtpAttempts = 0;

    await admin.save();

    await getTransporter().sendMail({
      from: `"A S Tours & Travels" <${process.env.EMAIL_USER}>`,
      to: ADMIN_EMAIL,
      subject: "Admin Password Reset OTP",
      text: `Your OTP is ${otp}. It expires in 5 minutes. Do not share this code.`,
      html: `
        <h2>A S Tours & Travels</h2>
        <p>Your Admin Password Reset OTP:</p>
        <h1 style="letter-spacing:8px">${otp}</h1>
        <p>This OTP expires in 5 minutes.</p>
        <p>Do not share this code with anyone.</p>
      `
    });

    return res.json({
      success: true,
      message: "OTP sent to your registered email"
    });

  } catch (error) {
    console.error("Send OTP:", error);
    return res.status(500).json({
      success: false,
      message: "OTP email failed. Check Gmail SMTP settings."
    });
  }
});

// VERIFY OTP
router.post("/forgot-password/verify-otp", async (req, res) => {
  try {
    const email = String(req.body.email || "").toLowerCase().trim();
    const otp = String(req.body.otp || "").trim();

    if (email !== ADMIN_EMAIL || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Enter valid email and 6-digit OTP"
      });
    }

    const admin = await Admin.findOne({
      email: ADMIN_EMAIL,
      isActive: true
    }).select("+resetOtpHash +resetOtpExpires +resetOtpAttempts");

    if (!admin || !admin.resetOtpHash || !admin.resetOtpExpires) {
      return res.status(400).json({
        success: false,
        message: "Please request a new OTP"
      });
    }

    if (admin.resetOtpExpires.getTime() < Date.now()) {
      admin.resetOtpHash = undefined;
      admin.resetOtpExpires = undefined;
      admin.resetOtpAttempts = 0;
      await admin.save();

      return res.status(400).json({
        success: false,
        message: "OTP expired. Request a new OTP."
      });
    }

    if (admin.resetOtpAttempts >= 5) {
      admin.resetOtpHash = undefined;
      admin.resetOtpExpires = undefined;
      admin.resetOtpAttempts = 0;
      await admin.save();

      return res.status(429).json({
        success: false,
        message: "Too many attempts. Request a new OTP."
      });
    }

    const hash = crypto.createHash("sha256").update(otp).digest("hex");

    if (hash !== admin.resetOtpHash) {
      admin.resetOtpAttempts += 1;
      await admin.save();

      return res.status(400).json({
        success: false,
        message: "Incorrect OTP"
      });
    }

    const resetToken = jwt.sign(
      {
        id: admin._id.toString(),
        purpose: "admin-password-reset"
      },
      process.env.JWT_SECRET,
      { expiresIn: "10m" }
    );

    admin.resetOtpHash = undefined;
    admin.resetOtpExpires = undefined;
    admin.resetOtpAttempts = 0;
    await admin.save();

    return res.json({
      success: true,
      message: "OTP verified successfully",
      resetToken
    });

  } catch (error) {
    console.error("Verify OTP:", error);
    return res.status(500).json({
      success: false,
      message: "OTP verification failed"
    });
  }
});

// RESET PASSWORD
router.post("/forgot-password/reset", async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;

    if (!resetToken || typeof newPassword !== "string" || newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must contain at least 8 characters"
      });
    }

    let decoded;

    try {
      decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({
        success: false,
        message: "Reset session expired. Request a new OTP."
      });
    }

    if (decoded.purpose !== "admin-password-reset") {
      return res.status(401).json({
        success: false,
        message: "Invalid reset token"
      });
    }

    const admin = await Admin.findOne({
      _id: decoded.id,
      email: ADMIN_EMAIL,
      isActive: true
    }).select("+password");

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin account not found"
      });
    }

    admin.password = await bcrypt.hash(newPassword, 12);
    await admin.save();

    return res.json({
      success: true,
      message: "Password reset successful. Please login."
    });

  } catch (error) {
    console.error("Reset Password:", error);
    return res.status(500).json({
      success: false,
      message: "Password reset failed"
    });
  }
});

module.exports = router;
