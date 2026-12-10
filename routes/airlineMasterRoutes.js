
const express = require("express");
const router = express.Router();

const AirlineMaster = require("../models/AirlineMaster");
const adminAuth = require("../middleware/adminAuth");

// GET ALL AIRLINE RECORDS
router.get("/", adminAuth, async (req, res) => {
  try {
    const airlines = await AirlineMaster.find()
      .sort({ airlineName: 1, from: 1, to: 1 });

    res.json({
      success: true,
      count: airlines.length,
      airlines
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// GET AIRLINES FOR SELECTED ROUTE
router.get("/route/search", adminAuth, async (req, res) => {
  try {
    const from = String(req.query.from || "").trim().toUpperCase();
    const to = String(req.query.to || "").trim().toUpperCase();

    if (!from || !to) {
      return res.status(400).json({
        success: false,
        message: "From and To airports are required"
      });
    }

    const airlines = await AirlineMaster.find({
      from,
      to,
      isActive: true
    }).sort({ airlineName: 1, flightNumber: 1 });

    res.json({
      success: true,
      count: airlines.length,
      airlines
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// ADD AIRLINE FLIGHT
router.post("/", adminAuth, async (req, res) => {
  try {
    const airline = new AirlineMaster(req.body);
    await airline.save();

    res.status(201).json({
      success: true,
      message: "Airline flight added successfully",
      airline
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

// UPDATE AIRLINE FLIGHT
router.put("/:id", adminAuth, async (req, res) => {
  try {
    const airline = await AirlineMaster.findByIdAndUpdate(
      req.params.id,
      req.body,
      {
        new: true,
        runValidators: true
      }
    );

    if (!airline) {
      return res.status(404).json({
        success: false,
        message: "Airline record not found"
      });
    }

    res.json({
      success: true,
      message: "Airline flight updated successfully",
      airline
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

// DELETE AIRLINE FLIGHT
router.delete("/:id", adminAuth, async (req, res) => {
  try {
    const airline = await AirlineMaster.findByIdAndDelete(
      req.params.id
    );

    if (!airline) {
      return res.status(404).json({
        success: false,
        message: "Airline record not found"
      });
    }

    res.json({
      success: true,
      message: "Airline flight deleted successfully"
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

module.exports = router;