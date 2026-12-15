
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const {
  StandardCheckoutClient,
  StandardCheckoutPayRequest,
  Env,
  CallbackType,
} = require("@phonepe-pg/pg-sdk-node");

const Booking = require("../models/Booking");
const Customer = require("../models/Customer");

const router = express.Router();

// =====================================
// CUSTOMER AUTHENTICATION
// =====================================

async function requireCustomer(req, res, next) {
  try {
    const match = String(req.headers.authorization || "").match(
      /^Bearer\s+(.+)$/i
    );

    if (!match) {
      return res.status(401).json({
        success: false,
        message: "Customer login required.",
      });
    }

    if (!process.env.JWT_SECRET) {
      console.error("JWT_SECRET is not configured.");

      return res.status(500).json({
        success: false,
        message: "Authentication configuration error.",
      });
    }

    const decoded = jwt.verify(
      match[1].trim(),
      process.env.JWT_SECRET
    );

    if (
      decoded.purpose !== "customer-account" ||
      !mongoose.Types.ObjectId.isValid(decoded.customerId)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid customer session. Please sign in again.",
      });
    }

    const customer = await Customer.findById(decoded.customerId);

    if (!customer || customer.isActive !== true) {
      return res.status(403).json({
        success: false,
        message: "Customer account not found or inactive.",
      });
    }

    req.customer = customer;
    req.customerId = customer._id;
    req.customerEmail = customer.isEmailVerified
      ? customer.email
      : null;
    req.customerMobile = customer.isMobileVerified
      ? customer.mobile
      : null;

    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired customer session. Please sign in again.",
    });
  }
}

// =====================================
// SAFE BOOKING RESPONSE
// =====================================

function safeBookingSummary(booking) {
  return {
    _id: booking._id,
    bookingReference: booking.bookingReference,
    initialPNR: booking.initialPNR,
    totalFare: booking.totalFare,
    currency: booking.currency,
    paymentStatus: booking.paymentStatus,
    paymentState: booking.paymentState,
    bookingStatus: booking.bookingStatus,
    paymentReviewRequired: Boolean(
      booking.paymentReviewRequired
    ),
  };
}

// =====================================
// PHONEPE PAYMENT VERIFICATION
// =====================================

function getVerifiedPaymentDetail(statusData, expectedPaise) {
  if (!Array.isArray(statusData?.paymentDetails)) {
    return null;
  }

  return (
    statusData.paymentDetails.find((item) => {
      const transactionId = String(
        item?.transactionId || ""
      ).trim();

      const amount = Number(item?.amount);

      return (
        Boolean(transactionId) &&
        item?.state === "COMPLETED" &&
        Number.isSafeInteger(amount) &&
        amount === expectedPaise
      );
    }) || null
  );
}

function statusMatchesBooking(statusData, booking) {
  if (!statusData || !booking) {
    return false;
  }

  const expectedAmountINR = Number(
    booking.paymentAmountINR || booking.totalFare
  );

  if (
    !Number.isFinite(expectedAmountINR) ||
    expectedAmountINR <= 0
  ) {
    return false;
  }

  const expectedPaise = Math.round(
    expectedAmountINR * 100
  );

  const receivedPaise = Number(statusData.amount);

  const expectedOrderId = String(
    booking.paymentOrderId || ""
  );

  const receivedOrderId = String(
    statusData.merchantOrderId || ""
  );

  return (
    booking.paymentProvider === "PhonePe" &&
    Boolean(expectedOrderId) &&
    statusData.state === "COMPLETED" &&
    receivedOrderId === expectedOrderId &&
    Number.isSafeInteger(expectedPaise) &&
    Number.isSafeInteger(receivedPaise) &&
    receivedPaise === expectedPaise &&
    Boolean(
      getVerifiedPaymentDetail(
        statusData,
        expectedPaise
      )
    )
  );
}

// =====================================
// PHONEPE CLIENT
// =====================================

function getPhonePeClient() {
  const clientId = process.env.PHONEPE_CLIENT_ID;
  const clientSecret = process.env.PHONEPE_CLIENT_SECRET;

  const clientVersion = Number(
    process.env.PHONEPE_CLIENT_VERSION || 1
  );

  const phonePeEnv = String(
    process.env.PHONEPE_ENV || "SANDBOX"
  ).toUpperCase();

  if (!clientId || !clientSecret) {
    throw new Error(
      "PhonePe configuration is missing."
    );
  }

  if (
    !Number.isInteger(clientVersion) ||
    clientVersion <= 0
  ) {
    throw new Error(
      "Invalid PhonePe client version."
    );
  }

  if (!["SANDBOX", "PRODUCTION"].includes(phonePeEnv)) {
    throw new Error(
      "Invalid PHONEPE_ENV configuration."
    );
  }

  const env =
    phonePeEnv === "PRODUCTION"
      ? Env.PRODUCTION
      : Env.SANDBOX;

  return StandardCheckoutClient.getInstance(
    clientId,
    clientSecret,
    clientVersion,
    env
  );
}

// =====================================
// MARK BOOKING AS PAID
// DEFENSE-IN-DEPTH VERIFICATION
// =====================================

async function markBookingAsPaid(booking, statusData) {
  if (!booking) {
    throw new Error("Booking not found.");
  }

  if (!statusMatchesBooking(statusData, booking)) {
    throw new Error(
      "PhonePe payment verification failed. Booking was not marked as Paid."
    );
  }

  const expectedAmountINR = Number(
    booking.paymentAmountINR || booking.totalFare
  );

  const expectedPaise = Math.round(
    expectedAmountINR * 100
  );

  const txnDetail = getVerifiedPaymentDetail(
    statusData,
    expectedPaise
  );

  if (!txnDetail) {
    throw new Error(
      "Verified PhonePe transaction ID not found."
    );
  }

  const now = new Date();

  const bookingExpired =
    booking.bookingStatus === "Cancelled" ||
    (
      booking.pendingExpiresAt &&
      new Date(booking.pendingExpiresAt).getTime() <=
        now.getTime()
    );

  const setFields = {
    paymentStatus: "Paid",
    paymentState: "COMPLETED",
    paymentProvider: "PhonePe",
    paymentTransactionId: String(
      txnDetail.transactionId
    ).trim(),
    paymentReference:
      statusData.orderId || booking.paymentOrderId,
    paymentAmount: expectedAmountINR,
    paymentVerifiedAt: now,
  };

  if (bookingExpired) {
    setFields.paymentReviewRequired = true;
    setFields.latePaymentAt = now;
  }

  const updatedBooking = await Booking.findOneAndUpdate(
    {
      _id: booking._id,
      paymentProvider: "PhonePe",
      paymentOrderId: booking.paymentOrderId,
      paymentStatus: { $ne: "Paid" },

      ...(bookingExpired
        ? {
            $or: [
              { bookingStatus: "Cancelled" },
              {
                bookingStatus: "Pending",
                pendingExpiresAt: { $lte: now },
              },
            ],
          }
        : {
            bookingStatus: "Pending",
            pendingExpiresAt: { $gt: now },
          }),
    },
    {
      $set: setFields,

      $unset: {
        ...(bookingExpired
          ? {}
          : { pendingExpiresAt: 1 }),

        paymentOrderLockToken: 1,
        paymentOrderLockUntil: 1,
        paymentOrderLockStartedAt: 1,
      },
    },
    {
      new: true,
      runValidators: true,
    }
  );

  if (updatedBooking) {
    return updatedBooking;
  }

  // Another request may have completed payment first.
  const latestBooking = await Booking.findById(
    booking._id
  );

  if (
    latestBooking &&
    latestBooking.paymentStatus === "Paid" &&
    latestBooking.paymentVerifiedAt &&
    latestBooking.paymentProvider === "PhonePe" &&
    latestBooking.paymentState === "COMPLETED" &&
    latestBooking.paymentTransactionId
  ) {
    return latestBooking;
  }

  throw new Error(
    "Payment state changed during verification. Booking was not updated."
  );
}

// =====================================
// WEBHOOK EVENT HELPERS
// =====================================

function isCompletedWebhookEvent(type) {
  return (
    type === CallbackType.CHECKOUT_ORDER_COMPLETED ||
    type === "CHECKOUT_ORDER_COMPLETED" ||
    type === "checkout.order.completed" ||
    type === "6"
  );
}

function isFailedWebhookEvent(type) {
  return (
    type === CallbackType.CHECKOUT_ORDER_FAILED ||
    type === "CHECKOUT_ORDER_FAILED" ||
    type === "checkout.order.failed" ||
    type === "7"
  );
}

// =====================================
// 1. CREATE PAYMENT ORDER
// =====================================

router.post(
  "/create-order",
  requireCustomer,
  async (req, res) => {
    let lockToken = null;
    let merchantOrderId = null;

    try {
      const { bookingId } = req.body;

      if (
        !bookingId ||
        !mongoose.isValidObjectId(bookingId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Valid bookingId is required.",
        });
      }

      const booking = await Booking.findOne({
        _id: bookingId,
        customerId: req.customerId,
      });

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

      if (
        booking.bookingStatus !== "Pending" ||
        (
          booking.pendingExpiresAt &&
          new Date(booking.pendingExpiresAt).getTime() <=
            Date.now()
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "This booking is no longer eligible for payment. Please contact support.",
        });
      }

      if (booking.paymentReviewRequired === true) {
        return res.status(409).json({
          success: false,
          message: "This payment requires administrator review. Please contact support.",
        });
      }

      const reuseCheckout = (b) =>
        b.paymentProvider === "PhonePe" &&
        b.paymentOrderId &&
        b.paymentCheckoutUrl &&
        b.paymentState === "PENDING";

      if (reuseCheckout(booking)) {
        return res.json({
          success: true,
          orderId: booking.paymentOrderId,
          paymentUrl: booking.paymentCheckoutUrl,
          redirectUrl: booking.paymentCheckoutUrl,
          amountINR: Number(
            booking.paymentAmountINR || booking.totalFare
          ),
          reused: true,
        });
      }

      if (booking.paymentProvider === "PhonePe" && booking.paymentOrderId) {
        return res.status(409).json({
          success: false,
          orderId: booking.paymentOrderId,
          reconciliationRequired: true,
          message: "An earlier PhonePe order is linked to this booking. Check its status before retrying.",
        });
      }

      if (booking.paymentProvider === "PhonePe" && booking.paymentOrderId) {
        return res.status(409).json({
          success: false,
          orderId: booking.paymentOrderId,
          reconciliationRequired: true,
          message: "An earlier PhonePe order exists. Check its payment status before retrying.",
        });
      }

      const amountINR = Number(
        booking.paymentAmountINR ||
        booking.totalFare ||
        0
      );

      if (
        !Number.isFinite(amountINR) ||
        amountINR <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid payment amount.",
        });
      }

      const amountInPaise = Math.round(
        amountINR * 100
      );

      if (
        !Number.isSafeInteger(amountInPaise) ||
        amountInPaise <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid payment amount.",
        });
      }

      const now = new Date();

      lockToken = new mongoose.Types.ObjectId().toString();

      const lockUntil = new Date(
        now.getTime() + 5 * 60 * 1000
      );

      const lockedBooking = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          customerId: req.customerId,
          paymentStatus: { $ne: "Paid" },
          bookingStatus: "Pending",
          pendingExpiresAt: { $gt: now },
          paymentReviewRequired: { $ne: true },
          paymentOrderId: { $in: [null, ""] },

          $or: [
            { paymentOrderLockUntil: null },
            { paymentOrderLockUntil: { $exists: false } },
            { paymentOrderLockUntil: { $lte: now } },
          ],
        },
        {
          $set: {
            paymentOrderLockToken: lockToken,
            paymentOrderLockUntil: lockUntil,
            paymentOrderLockStartedAt: now,
          },
        },
        { new: true }
      );

      if (!lockedBooking) {
        return res.status(409).json({
          success: false,
          message: "Payment order is already being created. Please wait and try again.",
        });
      }

      if (reuseCheckout(lockedBooking)) {
        await Booking.updateOne(
          {
            _id: lockedBooking._id,
            paymentOrderLockToken: lockToken,
          },
          {
            $unset: {
              paymentOrderLockToken: 1,
              paymentOrderLockUntil: 1,
              paymentOrderLockStartedAt: 1,
            },
          }
        );

        return res.json({
          success: true,
          orderId: lockedBooking.paymentOrderId,
          paymentUrl: lockedBooking.paymentCheckoutUrl,
          redirectUrl: lockedBooking.paymentCheckoutUrl,
          amountINR: Number(
            lockedBooking.paymentAmountINR ||
            lockedBooking.totalFare
          ),
          reused: true,
        });
      }

      merchantOrderId =
        `${lockedBooking.bookingReference}_${Date.now()}`;

      const frontendBase = (
        process.env.FRONTEND_URL ||
        "https://www.astoursandtravels.in"
      ).replace(/\/+$/, "");

      const redirectUrl =
        `${frontendBase}/?page=payment-result` +
        `&orderId=${encodeURIComponent(merchantOrderId)}` +
        `&bookingId=${encodeURIComponent(
          String(lockedBooking._id)
        )}`;

      const preparedBooking = await Booking.findOneAndUpdate(
        {
          _id: lockedBooking._id,
          paymentOrderLockToken: lockToken,
          paymentStatus: { $ne: "Paid" },
          bookingStatus: "Pending",
          paymentOrderId: { $in: [null, ""] },
        },
        {
          $set: {
            paymentProvider: "PhonePe",
            paymentOrderId: merchantOrderId,
            paymentCheckoutUrl: null,
            paymentAmountINR: amountINR,
            paymentState: "CREATING",
          },
        },
        { new: true }
      );

      if (!preparedBooking) {
        await Booking.updateOne(
          { _id: lockedBooking._id, paymentOrderLockToken: lockToken },
          {
            $unset: {
              paymentOrderLockToken: 1,
              paymentOrderLockUntil: 1,
              paymentOrderLockStartedAt: 1,
            },
          }
        );
        return res.status(409).json({
          success: false,
          message: "Could not safely prepare the PhonePe order. Please check payment status.",
        });
      }

      const client = getPhonePeClient();

      const request = StandardCheckoutPayRequest.builder()
        .merchantOrderId(merchantOrderId)
        .amount(amountInPaise)
        .redirectUrl(redirectUrl)
        .build();

      const response = await client.pay(request);

      const checkoutUrl = response?.redirectUrl || "";

      if (!checkoutUrl) {
        throw new Error(
          "PhonePe response did not include a checkout URL; reconciliation required."
        );
      }

      const savedBooking = await Booking.findOneAndUpdate(
        {
          _id: lockedBooking._id,
          paymentOrderLockToken: lockToken,
          paymentOrderId: merchantOrderId,
          paymentStatus: { $ne: "Paid" },
          bookingStatus: "Pending",
        },
        {
          $set: {
            paymentProvider: "PhonePe",
            paymentOrderId: merchantOrderId,
            paymentCheckoutUrl: checkoutUrl,
            paymentState: "PENDING",
          },
          $unset: {
            paymentOrderLockToken: 1,
            paymentOrderLockUntil: 1,
            paymentOrderLockStartedAt: 1,
          },
        },
        { new: true }
      );

      if (!savedBooking) {
        throw new Error(
          "PhonePe order response received but booking update failed; reconciliation required."
        );
      }

      return res.json({
        success: true,
        orderId: merchantOrderId,
        phonepeOrderId: response?.orderId || "",
        paymentUrl: checkoutUrl,
        redirectUrl: checkoutUrl,
        amountINR,
      });
    } catch (error) {
      if (lockToken && merchantOrderId) {
        try {
          await Booking.updateOne(
            {
              paymentOrderId: merchantOrderId,
              paymentOrderLockToken: lockToken,
              paymentStatus: { $ne: "Paid" },
            },
            {
              $set: { paymentState: "RECONCILIATION_REQUIRED" },
              $unset: {
                paymentOrderLockToken: 1,
                paymentOrderLockUntil: 1,
                paymentOrderLockStartedAt: 1,
              },
            }
          );
        } catch (reconciliationError) {
          console.error(
            "PhonePe order reconciliation update failed:",
            reconciliationError.message || reconciliationError
          );
        }
      }

      console.error(
        "PhonePe Create Order Error:",
        error.message || error
      );

      return res.status(500).json({
        success: false,
        message: "Unable to confirm payment order creation. Please wait before retrying.",
      });
    }
  }
);

// =====================================
// 2. PHONEPE WEBHOOK
// AUTHENTICATION + SERVER VERIFICATION
// =====================================

router.post("/webhook", async (req, res) => {
  try {
    // 1. Read credentials and callback data.
    const username =
      process.env.PHONEPE_CALLBACK_USERNAME;

    const password =
      process.env.PHONEPE_CALLBACK_PASSWORD;

    const authorization = req.get("Authorization");

    const rawBody = req.rawBody;

    if (!username || !password) {
      console.error(
        "PhonePe webhook credentials are not configured."
      );

      return res.status(500).json({
        success: false,
        message: "Webhook authentication configuration error.",
      });
    }

    if (!authorization || typeof rawBody !== "string") {
      return res.status(400).json({
        success: false,
        message: "Missing webhook authentication or raw request body.",
      });
    }

    // 2. Authenticate using PhonePe SDK.
    const client = getPhonePeClient();

    let callbackResponse;

    try {
      callbackResponse = client.validateCallback(
        username,
        password,
        authorization,
        rawBody
      );
    } catch (authError) {
      // Never log credentials or Authorization header.
      console.error(
        "PhonePe webhook authentication failed."
      );

      return res.status(401).json({
        success: false,
        message: "Invalid webhook authentication.",
      });
    }

    const payload = callbackResponse?.payload;
    const callbackType = callbackResponse?.type;

    if (!payload || typeof payload !== "object") {
      return res.status(400).json({
        success: false,
        message: "Invalid PhonePe callback payload.",
      });
    }

    // 3. Identify supported Checkout events.
    const completedEvent =
      isCompletedWebhookEvent(callbackType);

    const failedEvent =
      isFailedWebhookEvent(callbackType);

    if (!completedEvent && !failedEvent) {
      // Acknowledge other authenticated event types.
      return res.status(200).json({
        success: true,
        message: "Authenticated webhook event acknowledged.",
      });
    }

    // 4. The merchant order ID must match our saved ID.
    const merchantOrderId = String(
      payload.merchantOrderId || ""
    ).trim();

    if (
      !merchantOrderId ||
      merchantOrderId.length > 200
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid merchant order reference.",
      });
    }

    // 5. Find the corresponding booking.
    const booking = await Booking.findOne({
      paymentProvider: "PhonePe",
      paymentOrderId: merchantOrderId,
    });

    if (!booking) {
      console.warn(
        "PhonePe webhook received for an unknown merchant order."
      );

      return res.status(404).json({
        success: false,
        message: "No matching booking found.",
      });
    }

    // 6. Check callback amount against the booking.
    const expectedAmountINR = Number(
      booking.paymentAmountINR || booking.totalFare
    );

    const expectedPaise = Math.round(
      expectedAmountINR * 100
    );

    const callbackAmount = Number(payload.amount);

    if (
      !Number.isSafeInteger(expectedPaise) ||
      expectedPaise <= 0 ||
      !Number.isSafeInteger(callbackAmount) ||
      callbackAmount !== expectedPaise
    ) {
      console.error(
        "PhonePe webhook amount mismatch:",
        booking.bookingReference
      );

      return res.status(400).json({
        success: false,
        message: "Payment amount verification failed.",
      });
    }

    // 7. Verify the order directly with PhonePe.
    const statusResponse = await client.getOrderStatus(
      merchantOrderId,
      true
    );

    if (
      !statusResponse ||
      String(statusResponse.merchantOrderId || "") !==
        merchantOrderId
    ) {
      console.error(
        "PhonePe server order reference mismatch."
      );

      return res.status(400).json({
        success: false,
        message: "PhonePe order verification failed.",
      });
    }

    const serverAmount = Number(statusResponse.amount);

    if (
      !Number.isSafeInteger(serverAmount) ||
      serverAmount !== expectedPaise
    ) {
      console.error(
        "PhonePe server payment amount mismatch."
      );

      return res.status(400).json({
        success: false,
        message: "PhonePe server amount verification failed.",
      });
    }

    // 8. Completed payment.
    if (completedEvent) {
      if (
        payload.state !== "COMPLETED" ||
        statusResponse.state !== "COMPLETED" ||
        !statusMatchesBooking(statusResponse, booking)
      ) {
        // Do not mark the booking Paid.
        return res.status(200).json({
          success: true,
          message: "Callback received. Payment is awaiting verification.",
        });
      }

      await markBookingAsPaid(
        booking,
        statusResponse
      );

      return res.status(200).json({
        success: true,
        message: "PhonePe payment verified successfully.",
      });
    }

    // 9. Failed payment.
    if (failedEvent) {
      if (
        payload.state !== "FAILED" ||
        statusResponse.state !== "FAILED"
      ) {
        return res.status(200).json({
          success: true,
          message: "Callback received. Failure is awaiting verification.",
        });
      }

      // Atomic update: never downgrade an already Paid booking.
      await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          paymentProvider: "PhonePe",
          paymentOrderId: merchantOrderId,
          paymentStatus: { $ne: "Paid" },
        },
        {
          $set: {
            paymentStatus: "Failed",
            paymentState: "FAILED",
          },
        },
        {
          new: true,
          runValidators: true,
        }
      );

      return res.status(200).json({
        success: true,
        message: "PhonePe failed payment verified.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Webhook acknowledged.",
    });
  } catch (error) {
    console.error(
      "PhonePe Webhook Processing Error:",
      error.message || error
    );

    // Non-2xx allows the provider to retry transient failures.
    return res.status(500).json({
      success: false,
      message: "Unable to process PhonePe webhook.",
    });
  }
});

// =====================================
// 3. CHECK PHONEPE ORDER STATUS
// =====================================

router.get(
  "/status/:orderId",
  requireCustomer,
  async (req, res) => {
    try {
      const orderId = String(
        req.params.orderId || ""
      );

      if (!orderId || orderId.length > 200) {
        return res.status(400).json({
          success: false,
          message: "Invalid payment order ID.",
        });
      }

      let booking = await Booking.findOne({
        paymentOrderId: orderId,
        customerId: req.customerId,
      });

      if (!booking) {
        return res.status(404).json({
          success: false,
          message: "Payment order not found for this customer.",
        });
      }

      if (booking.paymentProvider !== "PhonePe") {
        return res.status(400).json({
          success: false,
          message: "Invalid payment provider for this order.",
        });
      }

      const client = getPhonePeClient();

      // Always fetch authoritative status from PhonePe.
      const statusResponse = await client.getOrderStatus(
        orderId,
        true
      );

      const state = statusResponse?.state || "PENDING";

      if (
        state === "COMPLETED" &&
        statusMatchesBooking(statusResponse, booking)
      ) {
        await markBookingAsPaid(
          booking,
          statusResponse
        );
      } else if (state === "FAILED") {
  const expectedAmountINR = Number(
    booking.paymentAmountINR || booking.totalFare
  );

  const expectedPaise = Math.round(
    expectedAmountINR * 100
  );

  const responseOrderId = String(
    statusResponse?.merchantOrderId || ""
  ).trim();

  const responseAmount = Number(
    statusResponse?.amount
  );

  const validFailedResponse =
    statusResponse?.state === "FAILED" &&
    responseOrderId === orderId &&
    Number.isSafeInteger(expectedPaise) &&
    expectedPaise > 0 &&
    Number.isSafeInteger(responseAmount) &&
    responseAmount === expectedPaise;

  if (validFailedResponse) {
    await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        customerId: req.customerId,
        paymentProvider: "PhonePe",
        paymentOrderId: orderId,
        paymentStatus: { $ne: "Paid" },
      },
      {
        $set: {
          paymentStatus: "Failed",
          paymentState: "FAILED",
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );
  } else {
    console.warn(
      "PhonePe failed payment verification mismatch:",
      booking.bookingReference
    );
  }
      }

      // Return the latest database state.
      booking = await Booking.findById(booking._id);

      if (!booking) {
        return res.status(404).json({
          success: false,
          message: "Booking no longer exists.",
        });
      }

      return res.json({
        success: true,
        orderId,
        state,
        paymentStatus: booking.paymentStatus || "Pending",

        verified: Boolean(
          booking.paymentStatus === "Paid" &&
          booking.paymentVerifiedAt &&
          booking.paymentProvider === "PhonePe" &&
          booking.paymentState === "COMPLETED" &&
          booking.paymentTransactionId &&
          booking.paymentReviewRequired !== true
        ),

        booking: safeBookingSummary(booking),
      });
    } catch (error) {
      console.error(
        "PhonePe Status Check Error:",
        error.message || error
      );

      return res.status(500).json({
        success: false,
        message: "Unable to verify payment status.",
      });
    }
  }
);

module.exports = router;
