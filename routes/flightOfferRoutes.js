
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");

const FlightOffer = require("../models/FlightOffer");
const Currency = require("../models/Currency");

const {
  AIRPORT_TIMEZONES,
  getAirportDateRange,
  getDepartureDateTime,
} = require("../utils/flightOfferSearch");


async function validateOfferCurrency(code) {
  const normalized = String(code || "INR").toUpperCase();
  const currency = await Currency.findOne({ code: normalized, isActive: true });
  if (!currency) throw new Error(`Currency ${normalized} is not configured or active`);
  return normalized;
}

// GET ALL FLIGHT OFFERS
router.get("/", async (req, res) => {
  try {
    const { from, to, date, status } = req.query;

    const selectedStatus =
      status === "Inactive" ? "Inactive" : "Active";

    const filter = {
      offerStatus: selectedStatus,
    };

    if (from) {
      filter["fromAirport.code"] = String(from)
        .trim()
        .toUpperCase();
    }

    if (to) {
      filter["toAirport.code"] = String(to)
        .trim()
        .toUpperCase();
    }

    // Active customer offers must have available seats.
    if (selectedStatus === "Active") {
      filter.availableSeats = { $gt: 0 };
    }

    let timezone = null;

    // DATE FILTER
    if (date) {
      if (!from) {
        return res.status(400).json({
          success: false,
          message:
            "Departure airport is required when filtering by date.",
        });
      }

      const departureCode = String(from)
        .trim()
        .toUpperCase();

      timezone = AIRPORT_TIMEZONES[departureCode];

      if (!timezone) {
        return res.status(400).json({
          success: false,
          message: `Timezone not configured for ${departureCode}.`,
        });
      }

      const range = getAirportDateRange(
        String(date),
        timezone
      );

      if (!range) {
        return res.status(400).json({
          success: false,
          message: "Invalid date. Use YYYY-MM-DD.",
        });
      }

      filter.departureDate = {
        $gte: range.start,
        $lt: range.end,
      };
    }

    const flights = await FlightOffer.find(filter)
      .sort({
        departureDate: 1,
        departureTime: 1,
      })
      .lean();

    const now = new Date();

    // HIDE PAST DEPARTURES
    const validFlights = flights.filter((flight) => {
      // Keep inactive offers available for admin viewing.
      if (selectedStatus === "Inactive") {
        return true;
      }

      const departureCode = String(
        flight.fromAirport?.code || ""
      ).toUpperCase();

      const flightTimezone =
        timezone || AIRPORT_TIMEZONES[departureCode];

      if (!flightTimezone) {
        return false;
      }

      const departureDateTime = getDepartureDateTime(
        flight,
        flightTimezone
      );

      if (!departureDateTime) {
        return false;
      }

      return (
        departureDateTime.getTime() > now.getTime() &&
        Number(flight.availableSeats) > 0
      );
    });

    return res.json({
      success: true,
      count: validFlights.length,
      flights: validFlights,
    });
  } catch (error) {
    console.error("Get Flight Offers Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch flight offers",
      error: error.message,
    });
  }
});

// BULK CREATE FLIGHT OFFERS
router.post("/bulk", async (req, res) => {
  try {
    const { offers } = req.body;

    if (!Array.isArray(offers) || offers.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please provide flight offers as an array.",
      });
    }

    if (offers.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Maximum 100 offers allowed per request.",
      });
    }

    for (const offer of offers) {
      offer.currency = await validateOfferCurrency(offer.currency || "INR");
    }
    const documents = offers.map((offer) => new FlightOffer(offer));

    const errors = [];

    for (let i = 0; i < documents.length; i++) {
      try {
        await documents[i].validate();
      } catch (error) {
        errors.push({
          offerNumber: i + 1,
          message: error.message,
        });
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message:
          "Some offers have missing or invalid fields. Nothing was saved.",
        errors,
      });
    }

    const savedOffers = await FlightOffer.insertMany(
      documents
    );

    return res.status(201).json({
      success: true,
      message: "Flight offers saved successfully.",
      count: savedOffers.length,
      offers: savedOffers,
    });
  } catch (error) {
    console.error("Bulk Flight Offer Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to save bulk flight offers.",
      error: error.message,
    });
  }
});

// GET SINGLE FLIGHT OFFER
router.get("/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid flight ID",
      });
    }

    const flight = await FlightOffer.findById(
      req.params.id
    );

    if (!flight) {
      return res.status(404).json({
        success: false,
        message: "Flight offer not found",
      });
    }

    return res.json({
      success: true,
      flight,
    });
  } catch (error) {
    console.error("Get Single Flight Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// CREATE FLIGHT OFFER
router.post("/", async (req, res) => {
  try {
    const payload = { ...req.body, currency: await validateOfferCurrency(req.body.currency || "INR") };
    const flight = await FlightOffer.create(payload);

    return res.status(201).json({
      success: true,
      message: "Flight offer created successfully",
      flight,
    });
  } catch (error) {
    console.error("Create Flight Offer Error:", error);

    return res.status(400).json({
      success: false,
      message: "Unable to create flight offer",
      error: error.message,
    });
  }
});

// UPDATE FLIGHT OFFER
router.put("/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid flight ID",
      });
    }

    const payload = { ...req.body };
    if (payload.currency !== undefined) payload.currency = await validateOfferCurrency(payload.currency);
    const flight = await FlightOffer.findByIdAndUpdate(
      req.params.id,
      payload,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!flight) {
      return res.status(404).json({
        success: false,
        message: "Flight offer not found",
      });
    }

    return res.json({
      success: true,
      message: "Flight offer updated successfully",
      flight,
    });
  } catch (error) {
    console.error("Update Flight Offer Error:", error);

    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});

// CHANGE OFFER STATUS
router.patch("/:id/status", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid flight ID",
      });
    }

    const { offerStatus } = req.body;

    if (!["Active", "Inactive"].includes(offerStatus)) {
      return res.status(400).json({
        success: false,
        message: "Status must be Active or Inactive",
      });
    }

    const flight = await FlightOffer.findByIdAndUpdate(
      req.params.id,
      { offerStatus },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!flight) {
      return res.status(404).json({
        success: false,
        message: "Flight offer not found",
      });
    }

    return res.json({
      success: true,
      message: "Flight status updated",
      flight,
    });
  } catch (error) {
    console.error("Change Flight Status Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// DELETE FLIGHT OFFER
router.delete("/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid flight ID",
      });
    }

    const flight = await FlightOffer.findByIdAndDelete(
      req.params.id
    );

    if (!flight) {
      return res.status(404).json({
        success: false,
        message: "Flight offer not found",
      });
    }

    return res.json({
      success: true,
      message: "Flight offer deleted successfully",
    });
  } catch (error) {
    console.error("Delete Flight Offer Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

module.exports = router;