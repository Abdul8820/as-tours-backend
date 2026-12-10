
const express = require("express");
const router = express.Router();
const Service = require("../models/Service");
const adminAuth = require("../middleware/adminAuth");

const defaults = [
  ["Flights", "flights"],
  ["Hotels", "hotels"],
  ["Visa Services", "visa"],
  ["Holiday Packages", "holidays"],
  ["Umrah Packages", "umrah"],
  ["GAMCA Medical", "gamca-medical"],
  ["Passport Services", "passport"],
  ["PCC Services", "pcc"],
  ["Baggage Allowance", "baggage-allowance"],
  ["Extra Baggage", "extra-baggage"],
  ["Web Check-in", "web-checkin"],
  ["Taxi & Pickup/Drop", "taxi"],
  ["Taxi Partners", "taxi-partners"]
];

async function ensureDefaults() {
  for (const [index, [name, key]] of defaults.entries()) {
    await Service.updateOne(
      { key },
      {
        $setOnInsert: { name, key },
        $set: { displayOrder: index + 1 }
      },
      { upsert: true }
    );
  }
}

router.get("/public", async (req, res) => {
  try {
    await ensureDefaults();

    const services = await Service.find({
      key: { $in: defaults.map(item => item[1]) },
      isActive: true,
      isVisible: true,
      "channels.customerApp": true
    })
      .select("name key description displayOrder")
      .sort({ displayOrder: 1 });

    res.json({ success: true, count: services.length, services });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get("/", adminAuth, async (req, res) => {
  try {
    await ensureDefaults();

    const services = await Service.find({
      key: { $in: defaults.map(item => item[1]) }
    }).sort({ displayOrder: 1 });

    res.json({ success: true, count: services.length, services });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post("/", adminAuth, async (req, res) => {
  try {
    const service = await Service.create(req.body);
    res.status(201).json({ success: true, service });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

router.put("/:id", adminAuth, async (req, res) => {
  try {
    const service = await Service.findByIdAndUpdate(
      req.params.id, req.body, { new: true, runValidators: true }
    );
    if (!service) return res.status(404).json({ success: false, message: "Service not found" });
    res.json({ success: true, service });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

router.delete("/:id", adminAuth, async (req, res) => {
  try {
    const service = await Service.findByIdAndDelete(req.params.id);
    if (!service) return res.status(404).json({ success: false, message: "Service not found" });
    res.json({ success: true, message: "Service deleted" });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

module.exports = router;
