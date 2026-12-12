const express = require("express");
const crypto = require("crypto");
const mongoose = require("mongoose");
const {
  StandardCheckoutClient,
  StandardCheckoutPayRequest,
  Env,
} = require("@phonepe-pg/pg-sdk-node");

const Booking = require("../models/Booking");

let deliverTicket = null;
try {
  const ticketHelper = require("../utils/ticketDelivery");
  deliverTicket = ticketHelper.deliverTicket || ticketHelper;
} catch (e) {
  deliverTicket = null;
}

const router = express.Router();

function getPhonePeClient() {
  const clientId = process.env.PHONEPE_CLIENT_ID;
  const clientSecret = process.env.PHONEPE_CLIENT_SECRET;
  const clientVersion = Number(process.env.PHONEPE_CLIENT_VERSION || 1);
  const env =
    String(process.env.PHONEPE_ENV || "SANDBOX").toUpperCase() === "PRODUCTION"
      ? Env.PRODUCTION
      : Env.SANDBOX;

  if (!clientId || !clientSecret) {
    throw new Error("PHONEPE_CLIENT_ID or PHONEPE_CLIENT_SECRET is missing in .env");
  }

  return StandardCheckoutClient.getInstance(clientId, clientSecret, clientVersion, env);
}

function generateDuplicatePNR() {
  return "AS" + crypto.randomBytes(3).toString("hex").toUpperCase();
}

async function markBookingAsPaid(booking, statusData) {
  if (!booking || booking.paymentStatus === "Paid") return booking;

  const txnDetail = Array.isArray(statusData?.paymentDetails)
    ? statusData.paymentDetails[0]
    : null;

  booking.paymentStatus = "Paid";
  booking.paymentState = statusData?.state || "COMPLETED";
  booking.paymentProvider = "PhonePe";
  booking.paymentTransactionId =
    txnDetail?.transactionId || statusData?.orderId || booking.paymentOrderId;
  booking.paymentReference = statusData?.orderId || booking.paymentOrderId;
  booking.paymentAmount = booking.paymentAmountINR || booking.totalFare;
  booking.paymentVerifiedAt = new Date();
  booking.pendingExpiresAt = null;

  if (!booking.initialPNR) {
    booking.initialPNR = generateDuplicatePNR();
  }

  await booking.save();

  if (deliverTicket && !booking.stage1DeliveredAt && !booking.originalAirlinePNR) {
    try {
      await deliverTicket(booking, 1);
    } catch (err) {
      console.error("Ticket delivery error after PhonePe payment:", err.message);
    }
  }

  return booking;
}

// 1. CREATE PAYMENT ORDER
router.post("/create-order", async (req, res) => {
  try {
    const { bookingId } = req.body;
    if (!bookingId || !mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({
        success: false,
        message: "Valid bookingId is required.",
      });
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found.",
      });
    }

    if (booking.paymentStatus === "Paid") {
      return res.status(400).json({
        success: false,
        message: "This booking is already paid.",
      });
    }

    const amountINR = Number(booking.paymentAmountINR || booking.totalFare || 0);
    if (!Number.isFinite(amountINR) || amountINR <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment amount.",
      });
    }

    const amountInPaise = Math.round(amountINR * 100);
    const merchantOrderId = `${booking.bookingReference}_${Date.now()}`;

    const frontendBase = (
      process.env.FRONTEND_URL || "https://www.astoursandtravels.in"
    ).replace(/\/$/, "");
    const redirectUrl = `${frontendBase}/?page=payment-result&orderId=${encodeURIComponent(
      merchantOrderId
    )}&bookingId=${booking._id}`;

    const client = getPhonePeClient();
    const request = StandardCheckoutPayRequest.builder()
      .merchantOrderId(merchantOrderId)
      .amount(amountInPaise)
      .redirectUrl(redirectUrl)
      .build();

    const response = await client.pay(request);
    const checkoutUrl = response?.redirectUrl || "";

    if (!checkoutUrl) {
      return res.status(502).json({
        success: false,
        message: "PhonePe did not return a checkout URL.",
      });
    }

    booking.paymentProvider = "PhonePe";
    booking.paymentOrderId = merchantOrderId;
    booking.paymentCheckoutUrl = checkoutUrl;
    booking.paymentState = "PENDING";
    await booking.save();

    return res.json({
      success: true,
      orderId: merchantOrderId,
      phonepeOrderId: response?.orderId || "",
      paymentUrl: checkoutUrl,
      redirectUrl: checkoutUrl,
      amountINR,
    });
  } catch (error) {
    console.error("PhonePe Create Order Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Unable to initiate PhonePe payment.",
    });
  }
});

// 2. PHONEPE WEBHOOK
router.post("/webhook", async (req, res) => {
  try {
    const payload = req.body?.payload || req.body || {};
    const merchantOrderId =
      payload.merchantOrderId ||
      payload.originalMerchantOrderId ||
      req.body?.merchantOrderId;

    if (!merchantOrderId) {
      return res.status(400).json({ success: false, message: "Missing merchantOrderId" });
    }

    const client = getPhonePeClient();
    const statusResponse = await client.getOrderStatus(merchantOrderId);

    const booking = await Booking.findOne({ paymentOrderId: merchantOrderId });
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking not found for order" });
    }

    if (statusResponse?.state === "COMPLETED") {
      await markBookingAsPaid(booking, statusResponse);
    } else if (statusResponse?.state === "FAILED") {
      booking.paymentStatus = "Failed";
      booking.paymentState = "FAILED";
      await booking.save();
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("PhonePe Webhook Error:", error);
    return res.status(500).json({ success: false, message: "Webhook processing failed" });
  }
});

// 3. CHECK ORDER STATUS
router.get("/status/:orderId", async (req, res) => {
  try {
    const { orderId } = req.params;
    const booking = await Booking.findOne({ paymentOrderId: orderId });

    const client = getPhonePeClient();
    const statusResponse = await client.getOrderStatus(orderId);
    const state = statusResponse?.state || "PENDING";

    if (booking) {
      if (state === "COMPLETED") {
        await markBookingAsPaid(booking, statusResponse);
      } else if (state === "FAILED" && booking.paymentStatus !== "Paid") {
        booking.paymentStatus = "Failed";
        booking.paymentState = "FAILED";
        await booking.save();
      }
    }

    return res.json({
      success: true,
      orderId,
      state,
      paymentStatus: booking?.paymentStatus || (state === "COMPLETED" ? "Paid" : "Pending"),
      bookingReference: booking?.bookingReference || null,
      booking,
    });
  } catch (error) {
    console.error("PhonePe Status Check Error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Unable to verify payment status.",
    });
  }
});


router.get("/booking/:bookingId/status", async (req, res) => {
  try {
    const b = await Booking.findById(req.params.bookingId);
    if (!b) return res.status(404).json({ success: false, message: "Booking not found" });
    return res.json({
      success: true,
      verified: b.paymentStatus === "Paid",
      state: b.paymentStatus === "Paid" ? "COMPLETED" : "PENDING",
      paymentStatus: b.paymentStatus,
      bookingReference: b.bookingReference,
      booking: b,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
