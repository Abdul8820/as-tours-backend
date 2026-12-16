const express = require("express");
const Airport = require("../models/Airport");

const router = express.Router();

const DEFAULT_AIRPORTS = [
  { code: "KWI", name: "Kuwait International Airport", city: "Kuwait City", country: "Kuwait" },
  { code: "DXB", name: "Dubai International Airport", city: "Dubai", country: "UAE" },
  { code: "AUH", name: "Zayed International Airport", city: "Abu Dhabi", country: "UAE" },
  { code: "SHJ", name: "Sharjah International Airport", city: "Sharjah", country: "UAE" },
  { code: "RUH", name: "King Khalid International Airport", city: "Riyadh", country: "Saudi Arabia" },
  { code: "DMM", name: "King Fahd International Airport", city: "Dammam", country: "Saudi Arabia" },
  { code: "JED", name: "King Abdulaziz International Airport", city: "Jeddah", country: "Saudi Arabia" },
  { code: "DOH", name: "Hamad International Airport", city: "Doha", country: "Qatar" },
  { code: "BAH", name: "Bahrain International Airport", city: "Manama", country: "Bahrain" },
  { code: "MCT", name: "Muscat International Airport", city: "Muscat", country: "Oman" },

  { code: "HYD", name: "Rajiv Gandhi International Airport", city: "Hyderabad", country: "India" },
  { code: "BLR", name: "Kempegowda International Airport", city: "Bengaluru", country: "India" },
  { code: "MAA", name: "Chennai International Airport", city: "Chennai", country: "India" },
  { code: "BOM", name: "Chhatrapati Shivaji Maharaj International Airport", city: "Mumbai", country: "India" },
  { code: "DEL", name: "Indira Gandhi International Airport", city: "Delhi", country: "India" },
  { code: "AMD", name: "Sardar Vallabhbhai Patel International Airport", city: "Ahmedabad", country: "India" },
  { code: "COK", name: "Cochin International Airport", city: "Kochi", country: "India" },
  { code: "CCJ", name: "Calicut International Airport", city: "Kozhikode", country: "India" },
  { code: "TRV", name: "Trivandrum International Airport", city: "Thiruvananthapuram", country: "India" },
  { code: "IXE", name: "Mangalore International Airport", city: "Mangalore", country: "India" },
  { code: "CNN", name: "Kannur International Airport", city: "Kannur", country: "India" },
  { code: "TRZ", name: "Tiruchirappalli International Airport", city: "Tiruchirappalli", country: "India" },

  { code: "SIN", name: "Changi Airport", city: "Singapore", country: "Singapore" },
  { code: "KUL", name: "Kuala Lumpur International Airport", city: "Kuala Lumpur", country: "Malaysia" },
  { code: "BKK", name: "Suvarnabhumi Airport", city: "Bangkok", country: "Thailand" },
  { code: "DMK", name: "Don Mueang International Airport", city: "Bangkok", country: "Thailand" },
  { code: "HKT", name: "Phuket International Airport", city: "Phuket", country: "Thailand" },
  { code: "HAN", name: "Noi Bai International Airport", city: "Hanoi", country: "Vietnam" },
  { code: "SGN", name: "Tan Son Nhat International Airport", city: "Ho Chi Minh City", country: "Vietnam" },
  { code: "DAD", name: "Da Nang International Airport", city: "Da Nang", country: "Vietnam" },
];

async function seedDefaultAirports() {
  for (const airport of DEFAULT_AIRPORTS) {
    await Airport.updateOne(
      { code: airport.code },
      { $setOnInsert: airport },
      { upsert: true }
    );
  }

  console.log("Airport Master Seed Completed");
}

// Customer website and Admin can read active airports
router.get("/", async (req, res) => {
  try {
    const airports = await Airport.find({ isActive: true })
      .select("code name city country latitude longitude")
      .sort({ country: 1, city: 1 })
      .lean();

    res.json({
      success: true,
      count: airports.length,
      airports,
    });
  } catch (error) {
    console.error("Airport list error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to load airports",
    });
  }
});

// Search airports by code, city, name or country
router.get("/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();

    if (!q) {
      return res.json({ success: true, airports: [] });
    }

    const regex = new RegExp(
      q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );

    const airports = await Airport.find({
      isActive: true,
      $or: [
        { code: regex },
        { name: regex },
        { city: regex },
        { country: regex },
      ],
    })
      .select("code name city country latitude longitude")
      .limit(15)
      .lean();

    res.json({
      success: true,
      count: airports.length,
      airports,
    });
  } catch (error) {
    console.error("Airport search error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to search airports",
    });
  }
});

router.seedDefaultAirports = seedDefaultAirports;

module.exports = router;