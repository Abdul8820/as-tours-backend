require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

// ROUTES
const flightOfferRoutes = require("./routes/flightOfferRoutes");
const adminRoutes = require("./routes/adminRoutes");
const airlineMasterRoutes = require("./routes/airlineMasterRoutes");
const serviceRoutes = require("./routes/serviceRoutes");
const serviceDealRoutes = require("./routes/serviceDealRoutes");
const currencyRoutes = require("./routes/currencyRoutes");
const {
  updateExchangeRates,
} = require("./services/exchangeRateService");

const bookingRoutes = require("./routes/bookingRoutes");
const whatsappRoutes = require("./routes/whatsappRoutes");
const airportRoutes = require("./routes/airportRoutes");
const customerAuthRoutes = require("./routes/customerAuthRoutes");
const newsletterRoutes = require("./routes/newsletterRoutes");
const serviceApplicationRoutes = require("./routes/serviceApplicationRoutes");
const trainRoutes = require("./routes/trainRoutes");
const busRoutes = require("./routes/busRoutes");
const hotelRoutes = require("./routes/hotelRoutes");

// BOOKING EXPIRY SCHEDULER
const {
  startBookingExpiryScheduler,
} = require("./utils/bookingExpiry");

const app = express();

// SECURITY & MIDDLEWARE
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan("dev"));

// BASIC ROUTE
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to A S Tours & Travels API",
  });
});

// HEALTH CHECK
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "Backend is healthy",
    database:
      mongoose.connection.readyState === 1
        ? "Connected"
        : "Disconnected",
  });
});

// FLIGHT OFFER API
app.use("/api/flights", flightOfferRoutes);
app.use("/api/flight-offers", flightOfferRoutes);

// ADMIN API
app.use("/api/admin", adminRoutes);

// AIRLINE MASTER API
app.use("/api/airline-master", airlineMasterRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/service-deals", serviceDealRoutes);
app.use("/api/currencies", currencyRoutes);

// BOOKING API
app.use("/api/bookings", bookingRoutes);

// AIRPORT MASTER API
app.use("/api/airports", airportRoutes);

// WHATSAPP BUSINESS API
app.use("/api/whatsapp", whatsappRoutes);

// CUSTOMER AUTHENTICATION API
app.use("/api/customer", customerAuthRoutes);
app.use("/api/newsletter", newsletterRoutes);
app.use("/api/service-applications", serviceApplicationRoutes);

// TRAIN LIVE STATUS & TICKET REQUEST API
app.use("/api/trains", trainRoutes);
app.use("/api/buses", busRoutes);
app.use("/api/hotels", hotelRoutes);

// 404 HANDLER
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// SERVER & DATABASE CONNECTION
const PORT = process.env.PORT || 5001;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const startServer = async () => {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing in .env file");
    }

    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is missing in .env file");
    }

    await mongoose.connect(process.env.MONGODB_URI);

    console.log("MongoDB Connected Successfully!");

    // RUN ON STARTUP, THEN EVERY 24 HOURS.
    // A failed provider request does not stop the backend or erase saved rates.
    await updateExchangeRates();
    setInterval(() => {
      updateExchangeRates();
    }, ONE_DAY_MS);
    console.log("Daily Exchange Rate Scheduler Ready");

    // AIRPORT MASTER SEED
    await airportRoutes.seedDefaultAirports();

    console.log("Airport Master Ready");

    // START 30-MINUTE BOOKING EXPIRY CHECKER
    startBookingExpiryScheduler();

    console.log("Booking Expiry Scheduler Ready");

    app.listen(PORT, () => {
      console.log(
        `A S Tours & Travels Backend running on port ${PORT}`
      );

      console.log("Flight API Ready");
      console.log("Flight Offer API Ready");
      console.log("Admin API Ready");
      console.log("Airline Master API Ready");
      console.log("Airport Master API Ready");
      console.log("Booking API Ready");
      console.log("Booking Expiry Scheduler Ready");
      console.log("Customer Authentication API Ready");
      console.log("WhatsApp Business API Routes Ready");
      console.log("Train API Ready");
      console.log("Bus API Ready");
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

startServer();