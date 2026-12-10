const express = require("express");
const router = express.Router();

const ServiceDeal = require("../models/ServiceDeal");
const Service = require("../models/Service");
const adminAuth = require("../middleware/adminAuth");

// CUSTOMER APP: Active deals only
router.get("/public", async (req, res) => {
  try {
    const filter = { isActive: true };

    if (req.query.serviceKey) {
      filter.serviceKey = req.query.serviceKey;
    }

    const services = await Service.find({
      isActive: true,
      isVisible: true,
      "channels.customerApp": true
    }).select("key");

    const allowedKeys = services.map(item => item.key);
    filter.serviceKey = req.query.serviceKey
      ? { $in: allowedKeys.filter(key => key === req.query.serviceKey) }
      : { $in: allowedKeys };

    const deals = await ServiceDeal.find(filter)
      .sort({ displayOrder: 1, createdAt: -1 });

    res.json({ success: true, deals });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ADMIN: All deals
router.get("/", adminAuth, async (req, res) => {
  try {
    const filter = {};
    if (req.query.serviceKey) filter.serviceKey = req.query.serviceKey;

    const deals = await ServiceDeal.find(filter)
      .sort({ serviceKey: 1, displayOrder: 1, createdAt: -1 });

    res.json({ success: true, deals });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ADMIN: Add deal
router.post("/", adminAuth, async (req, res) => {
  try {
    const service = await Service.findOne({ key: req.body.serviceKey });
    if (!service) {
      return res.status(400).json({
        success: false,
        message: "Invalid service category"
      });
    }

    const deal = await ServiceDeal.create(req.body);
    res.status(201).json({ success: true, deal });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// ADMIN: Edit deal
router.put("/:id", adminAuth, async (req, res) => {
  try {
    const deal = await ServiceDeal.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );

    if (!deal) {
      return res.status(404).json({
        success: false,
        message: "Deal not found"
      });
    }

    res.json({ success: true, deal });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// ADMIN: Delete deal
router.delete("/:id", adminAuth, async (req, res) => {
  try {
    const deal = await ServiceDeal.findByIdAndDelete(req.params.id);

    if (!deal) {
      return res.status(404).json({
        success: false,
        message: "Deal not found"
      });
    }

    res.json({ success: true, message: "Deal deleted" });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

module.exports = router;