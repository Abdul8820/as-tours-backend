const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const Customer = require("../models/Customer");
const Notification = require("../models/Notification");
const adminAuth = require("../middleware/adminAuth");

const router = express.Router();

// Verify the logged-in customer from their JWT.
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

    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Session expired. Please sign in again.",
    });
  }
}

// ADMIN: Search customers by name or email.
router.get("/admin/customers", adminAuth, async (req, res) => {
  try {
    const search = String(req.query.search || "").trim();

    if (search.length < 2) {
      return res.json({ success: true, customers: [] });
    }

    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");

    const customers = await Customer.find({
      isActive: true,
      $or: [{ name: regex }, { email: regex }],
    })
      .select("_id name email mobile mobileCountryCode")
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    return res.json({ success: true, customers });
  } catch (error) {
    console.error("Notification customer search:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to search customers.",
    });
  }
});

// ADMIN: Send a personal notification.
router.post("/admin/send", adminAuth, async (req, res) => {
  try {
    const customerId = String(req.body.customerId || "").trim();
    const title = String(req.body.title || "").trim();
    const message = String(req.body.message || "").trim();
    const type = String(req.body.type || "general").trim();

    const allowedTypes = [
      "general",
      "flight_offer",
      "quotation",
      "booking",
      "payment",
      "ticket",
      "cancellation",
      "service",
    ];

    if (!mongoose.isValidObjectId(customerId)) {
      return res.status(400).json({
        success: false,
        message: "Select a valid customer.",
      });
    }

    if (!title || title.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Title is required (maximum 120 characters).",
      });
    }

    if (!message || message.length > 5000) {
      return res.status(400).json({
        success: false,
        message: "Message is required (maximum 5000 characters).",
      });
    }

    if (!allowedTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification category.",
      });
    }

    const customer = await Customer.findOne({
      _id: customerId,
      isActive: true,
    }).select("_id");

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Active customer not found.",
      });
    }

    const notification = await Notification.create({
      recipient: customer._id,
      title,
      message,
      type,
      createdBy: {
        adminId: req.admin.id,
        adminName: req.admin.name || "Admin",
      },
    });

    return res.status(201).json({
      success: true,
      message: "Notification sent successfully.",
      notification,
    });
  } catch (error) {
    console.error("Send notification:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to send notification.",
    });
  }
});

// CUSTOMER: Read only their own inbox.
router.get("/my", verifyCustomerToken, async (req, res) => {
  try {
    const notifications = await Notification.find({
      recipient: req.customerId,
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const unreadCount = await Notification.countDocuments({
      recipient: req.customerId,
      isRead: false,
    });

    return res.json({
      success: true,
      notifications,
      unreadCount,
    });
  } catch (error) {
    console.error("Customer notification inbox:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load your inbox.",
    });
  }
});

// CUSTOMER: Mark one of their own notifications as read.
router.patch("/:id/read", verifyCustomerToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID.",
      });
    }

    const notification = await Notification.findOneAndUpdate(
      {
        _id: req.params.id,
        recipient: req.customerId,
      },
      {
        $set: {
          isRead: true,
          readAt: new Date(),
        },
      },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found.",
      });
    }

    return res.json({
      success: true,
      notification,
    });
  } catch (error) {
    console.error("Mark notification read:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update notification.",
    });
  }
});

module.exports = router;
