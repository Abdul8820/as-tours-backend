
const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");

const Customer = require("../models/Customer");
const CustomerOTP = require("../models/CustomerOTP");
const { sendOTPEmail } = require("../config/email");

const router = express.Router();
const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID
);

const OTP_EXPIRY_MINUTES = 5;
const OTP_RESEND_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeMobile(mobile) {
  return String(mobile || "").replace(/[^\d]/g, "");
}

function hashOTP(otp) {
  const secret = process.env.OTP_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("OTP_SECRET or JWT_SECRET is missing");

  return crypto.createHmac("sha256", secret)
    .update(String(otp))
    .digest("hex");
}

function createOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

function createCustomerToken(customer) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is missing");
  }

  return jwt.sign({
    customerId: customer._id.toString(),
    email: customer.email || null,
    mobile: customer.mobile || null,
    purpose: "customer-account",
  }, process.env.JWT_SECRET, { expiresIn: "7d" });
}

function publicCustomer(customer) {
  return {
    id: customer._id,
    name: customer.name,
    email: customer.email || null,
    mobile: customer.mobile || null,
    isEmailVerified: customer.isEmailVerified,
    isMobileVerified: customer.isMobileVerified,
    isGoogleVerified: customer.isGoogleVerified,
    authProviders: customer.authProviders || [],
  };
}

async function saveOTP({ email = null, mobile = null, channel, purpose }) {
  const filter = email
    ? { email, purpose }
    : { mobile, purpose };

  const existing = await CustomerOTP.findOne(filter);

  if (
    existing &&
    Date.now() - existing.createdAt.getTime() <
      OTP_RESEND_SECONDS * 1000
  ) {
    const error = new Error("Please wait 60 seconds before requesting another OTP.");
    error.status = 429;
    throw error;
  }

  const otp = createOTP();

  if (channel === "email") {
    await sendOTPEmail(email, otp);
  } else {
    await sendWhatsAppOTP(mobile, otp);
  }

  await CustomerOTP.findOneAndUpdate(
    filter,
    {
      ...filter,
      channel,
      purpose,
      otpHash: hashOTP(otp),
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
      attempts: 0,
      createdAt: new Date(),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

async function sendWhatsAppOTP(mobile, otp) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const template = process.env.WHATSAPP_OTP_TEMPLATE_NAME;
  const language = process.env.WHATSAPP_OTP_LANGUAGE || "en";

  if (!token || !phoneId || !template) {
    throw new Error("WhatsApp OTP configuration is missing.");
  }

  const response = await fetch(
    `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v25.0"}/${phoneId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: mobile,
        type: "template",
        template: {
          name: template,
          language: { code: language },
          components: [{
            type: "body",
            parameters: [{
              type: "text",
              text: otp,
            }],
          }],
        },
      }),
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error("WhatsApp OTP API error:", data);
    throw new Error("Could not send WhatsApp OTP.");
  }
}

async function verifyOTP({ email = null, mobile = null, purpose, otp }) {
  const filter = email
    ? { email, purpose }
    : { mobile, purpose };

  const record = await CustomerOTP.findOne(filter);

  if (!record) {
    return { valid: false, message: "OTP not found. Please request a new OTP." };
  }

  if (record.expiresAt.getTime() <= Date.now()) {
    await CustomerOTP.deleteOne({ _id: record._id });
    return { valid: false, message: "OTP expired. Please request a new OTP." };
  }

  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    await CustomerOTP.deleteOne({ _id: record._id });
    return { valid: false, message: "Too many attempts. Request a new OTP." };
  }

  const submittedHash = hashOTP(otp);

  if (submittedHash !== record.otpHash) {
    record.attempts += 1;
    await record.save();

    return { valid: false, message: "Invalid OTP." };
  }

  await CustomerOTP.deleteOne({ _id: record._id });
  return { valid: true };
}

// EMAIL REGISTER
router.post("/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = normalizeEmail(req.body.email);
    const mobile = normalizeMobile(req.body.mobile);
    const password = String(req.body.password || "");

    if (!name || !email || !mobile || !password) {
      return res.status(400).json({
        success: false,
        message: "Name, email, mobile and password are required.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Invalid email address.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must contain at least 8 characters.",
      });
    }

    let customer = await Customer.findOne({ email });

    if (customer && customer.isEmailVerified) {
      return res.status(409).json({
        success: false,
        message: "Email already registered. Please login.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    if (customer) {
      customer.name = name;
      customer.mobile = mobile;
      customer.passwordHash = passwordHash;
    } else {
      customer = new Customer({
        name,
        email,
        mobile,
        passwordHash,
        authProviders: ["email"],
      });
    }

    await customer.save();

    await saveOTP({
      email,
      channel: "email",
      purpose: "verify-email",
    });

    res.status(201).json({
      success: true,
      message: "Registration successful. Email OTP sent.",
      email,
    });
  } catch (error) {
    console.error("Register error:", error);
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Registration failed.",
    });
  }
});

// VERIFY EMAIL
router.post("/verify-email", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || "").trim();

    if (!email || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Valid email and 6-digit OTP required.",
      });
    }

    const customer = await Customer.findOne({ email });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer not found.",
      });
    }

    const result = await verifyOTP({
      email,
      purpose: "verify-email",
      otp,
    });

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        message: result.message,
      });
    }

    customer.isEmailVerified = true;
    if (!customer.authProviders.includes("email")) {
      customer.authProviders.push("email");
    }
    await customer.save();

    res.json({
      success: true,
      message: "Email verified successfully.",
    });
  } catch (error) {
    console.error("Verify email error:", error);
    res.status(500).json({
      success: false,
      message: "Email verification failed.",
    });
  }
});

// RESEND EMAIL OTP
router.post("/resend-verification-otp", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const customer = await Customer.findOne({ email });

    if (!customer || customer.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: "Invalid or already verified account.",
      });
    }

    await saveOTP({
      email,
      channel: "email",
      purpose: "verify-email",
    });

    res.json({ success: true, message: "Email OTP sent." });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Could not resend OTP.",
    });
  }
});

// EMAIL PASSWORD LOGIN
router.post("/login", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || "");

    const customer = await Customer.findOne({ email });

    if (!customer || !customer.passwordHash) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    const matches = await bcrypt.compare(password, customer.passwordHash);

    if (!matches) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    if (!customer.isEmailVerified || !customer.isActive) {
      return res.status(403).json({
        success: false,
        message: "Please verify your email or contact support.",
      });
    }

    res.json({
      success: true,
      message: "Login successful.",
      token: createCustomerToken(customer),
      user: publicCustomer(customer),
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({
      success: false,
      message: "Login failed.",
    });
  }
});

// EMAIL OTP LOGIN - SEND OTP
router.post("/email/send-otp", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required.",
      });
    }

    const customer = await Customer.findOne({
      email,
      isEmailVerified: true,
      isActive: true,
    });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Account not found or email not verified.",
      });
    }

    await saveOTP({
      email,
      channel: "email",
      purpose: "email-login",
    });

    return res.json({
      success: true,
      message: "Email OTP sent successfully.",
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Could not send email OTP.",
    });
  }
});

// EMAIL OTP LOGIN - VERIFY OTP
router.post("/email/verify-otp", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || "").trim();

    if (!email || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Valid email and 6-digit OTP required.",
      });
    }

    const result = await verifyOTP({
      email,
      purpose: "email-login",
      otp,
    });

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        message: result.message,
      });
    }

    const customer = await Customer.findOne({
      email,
      isEmailVerified: true,
      isActive: true,
    });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer account not found.",
      });
    }

    return res.json({
      success: true,
      message: "Email OTP login successful.",
      token: createCustomerToken(customer),
      user: publicCustomer(customer),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Email OTP login failed.",
    });
  }
});

// WHATSAPP: SEND OTP
router.post("/whatsapp/send-otp", async (req, res) => {
  try {
    const mobile = normalizeMobile(req.body.mobile);

    if (mobile.length < 8 || mobile.length > 15) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid mobile number with country code.",
      });
    }

    await saveOTP({
      mobile,
      channel: "whatsapp",
      purpose: "whatsapp-login",
    });

    res.json({
      success: true,
      message: "WhatsApp OTP sent successfully.",
    });
  } catch (error) {
    console.error("WhatsApp send OTP error:", error);
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Could not send WhatsApp OTP.",
    });
  }
});

// WHATSAPP: VERIFY OTP AND LOGIN
router.post("/whatsapp/verify-otp", async (req, res) => {
  try {
    const mobile = normalizeMobile(req.body.mobile);
    const otp = String(req.body.otp || "").trim();

    if (!mobile || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Mobile number and 6-digit OTP required.",
      });
    }

    const result = await verifyOTP({
      mobile,
      purpose: "whatsapp-login",
      otp,
    });

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        message: result.message,
      });
    }

    let customer = await Customer.findOne({ mobile });

    if (!customer) {
      customer = await Customer.create({
        name: `Customer ${mobile.slice(-4)}`,
        mobile,
        isMobileVerified: true,
        authProviders: ["whatsapp"],
      });
    } else {
      customer.isMobileVerified = true;
      if (!customer.authProviders.includes("whatsapp")) {
        customer.authProviders.push("whatsapp");
      }
      await customer.save();
    }

    if (!customer.isActive) {
      return res.status(403).json({
        success: false,
        message: "Your account is inactive.",
      });
    }

    res.json({
      success: true,
      message: "WhatsApp login successful.",
      token: createCustomerToken(customer),
      user: publicCustomer(customer),
    });
  } catch (error) {
    console.error("WhatsApp verify error:", error);
    res.status(500).json({
      success: false,
      message: "WhatsApp login failed.",
    });
  }
});

// GOOGLE SIGN-IN
router.post("/google", async (req, res) => {
  try {
    const idToken = String(req.body.idToken || "");

    if (!idToken || !process.env.GOOGLE_CLIENT_ID) {
      return res.status(400).json({
        success: false,
        message: "Google token or Google Client ID is missing.",
      });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();

    if (!payload || !payload.sub || !payload.email || !payload.email_verified) {
      return res.status(401).json({
        success: false,
        message: "Google account verification failed.",
      });
    }

    const email = normalizeEmail(payload.email);
    let customer = await Customer.findOne({
      $or: [{ googleId: payload.sub }, { email }],
    });

    if (customer && customer.googleId && customer.googleId !== payload.sub) {
      return res.status(409).json({
        success: false,
        message: "This email is already linked to another Google account.",
      });
    }

    if (!customer) {
      customer = new Customer({
        name: payload.name || "Customer",
        email,
        googleId: payload.sub,
        isEmailVerified: true,
        isGoogleVerified: true,
        authProviders: ["google"],
      });
    } else {
      customer.googleId = payload.sub;
      customer.isGoogleVerified = true;
      customer.isEmailVerified = true;
      if (!customer.authProviders.includes("google")) {
        customer.authProviders.push("google");
      }
      if (!customer.name) customer.name = payload.name || "Customer";
    }

    await customer.save();

    if (!customer.isActive) {
      return res.status(403).json({
        success: false,
        message: "Your account is inactive.",
      });
    }

    res.json({
      success: true,
      message: "Google login successful.",
      token: createCustomerToken(customer),
      user: publicCustomer(customer),
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(401).json({
      success: false,
      message: "Google sign-in failed.",
    });
  }
});

// FORGOT PASSWORD
router.post("/forgot-password", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);

    const customer = await Customer.findOne({
      email,
      isEmailVerified: true,
      isActive: true,
    });

    if (customer) {
      await saveOTP({
        email,
        channel: "email",
        purpose: "reset-password",
      });
    }

    res.json({
      success: true,
      message: "If the account exists, a password reset OTP will be sent.",
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Could not send reset OTP.",
    });
  }
});

// RESET PASSWORD
router.post("/reset-password", async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || "").trim();
    const newPassword = String(req.body.newPassword || "");

    if (!email || !/^\d{6}$/.test(otp) || newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Valid email, OTP and password of at least 8 characters required.",
      });
    }

    const customer = await Customer.findOne({
      email,
      isEmailVerified: true,
      isActive: true,
    });

    if (!customer) {
      return res.status(400).json({
        success: false,
        message: "Unable to reset password.",
      });
    }

    const result = await verifyOTP({
      email,
      purpose: "reset-password",
      otp,
    });

    if (!result.valid) {
      return res.status(400).json({
        success: false,
        message: result.message,
      });
    }

    customer.passwordHash = await bcrypt.hash(newPassword, 12);
    await customer.save();

    res.json({
      success: true,
      message: "Password reset successfully.",
    });
  } catch (error) {
    console.error("Reset password error:", error);
    res.status(500).json({
      success: false,
      message: "Password reset failed.",
    });
  }
});

module.exports = router;
