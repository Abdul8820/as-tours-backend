
require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

// =====================================
// ROUTES
// =====================================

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
const notificationRoutes = require("./routes/notificationRoutes");
const newsletterRoutes = require("./routes/newsletterRoutes");
const serviceApplicationRoutes = require("./routes/serviceApplicationRoutes");
const trainRoutes = require("./routes/trainRoutes");
const busRoutes = require("./routes/busRoutes");
const hotelRoutes = require("./routes/hotelRoutes");
const paymentRoutes = require("./routes/paymentRoutes");

// =====================================
// BOOKING EXPIRY SCHEDULER
// =====================================

const {
  startBookingExpiryScheduler,
} = require("./utils/bookingExpiry");

// =====================================
// APP INITIALIZATION
// =====================================

const app = express();

const PORT = Number(process.env.PORT) || 5001;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// =====================================
// PHONEPE ENVIRONMENT VALIDATION
// =====================================

function validatePhonePeConfiguration() {
  const environment = String(
    process.env.PHONEPE_ENV || "SANDBOX"
  ).toUpperCase();

  if (!["SANDBOX", "PRODUCTION"].includes(environment)) {
    throw new Error(
      "PHONEPE_ENV must be SANDBOX or PRODUCTION."
    );
  }

  const clientId = process.env.PHONEPE_CLIENT_ID;
  const clientSecret = process.env.PHONEPE_CLIENT_SECRET;

  const clientVersion = Number(
    process.env.PHONEPE_CLIENT_VERSION || 1
  );

  if (!clientId || !clientSecret) {
    throw new Error(
      "PhonePe Client ID or Client Secret is missing."
    );
  }

  if (
    !Number.isSafeInteger(clientVersion) ||
    clientVersion <= 0
  ) {
    throw new Error(
      "Invalid PHONEPE_CLIENT_VERSION."
    );
  }

  if (environment === "PRODUCTION") {
    if (
      !process.env.PHONEPE_CALLBACK_USERNAME ||
      !process.env.PHONEPE_CALLBACK_PASSWORD
    ) {
      throw new Error(
        "PhonePe Production webhook credentials are missing."
      );
    }

    console.log(
      "PhonePe Environment: PRODUCTION"
    );

    console.log(
      "PhonePe Webhook Authentication Configuration: Ready"
    );
  } else {
    console.log(
      "PhonePe Environment: SANDBOX"
    );
  }

  return environment;
}

// =====================================
// SECURITY MIDDLEWARE
// =====================================

app.use(helmet());

app.use(
  cors()
);

// =====================================
// JSON BODY PARSER
// PHONEPE RAW BODY SUPPORT
// MUST BE BEFORE PAYMENT ROUTES
// =====================================

app.use(
  express.json({
    limit: "10mb",

    verify: (req, res, buf) => {
      // Preserve the exact incoming request body.
      // PhonePe SDK validateCallback() requires this.
      req.rawBody = buf.toString("utf8");
    },
  })
);

// URL ENCODED BODY SUPPORT

app.use(
  express.urlencoded({
    extended: true,
    limit: "10mb",
  })
);

// HTTP REQUEST LOGGING

app.use(
  morgan("dev")
);

// =====================================
// BASIC API
// =====================================

app.get("/", (req, res) => {
  return res.json({
    success: true,
    message: "Welcome to A S Tours & Travels API",
  });
});

// =====================================
// HEALTH CHECK
// =====================================

app.get("/api/health", (req, res) => {
  return res.json({
    success: true,
    message: "Backend is healthy",

    database:
      mongoose.connection.readyState === 1
        ? "Connected"
        : "Disconnected",

    phonePeEnvironment:
      String(process.env.PHONEPE_ENV || "SANDBOX").toUpperCase(),
  });
});

// =====================================
// FLIGHT OFFER API
// =====================================

app.use("/api/flights", flightOfferRoutes);

app.use("/api/flight-offers", flightOfferRoutes);

// =====================================
// ADMIN API
// =====================================

app.use("/api/admin", adminRoutes);

// =====================================
// MASTER APIs
// =====================================

app.use("/api/airline-master", airlineMasterRoutes);

app.use("/api/services", serviceRoutes);

app.use("/api/service-deals", serviceDealRoutes);

app.use("/api/currencies", currencyRoutes);

// =====================================
// BOOKING API
// =====================================

app.use("/api/bookings", bookingRoutes);

// =====================================
// AIRPORT MASTER API
// =====================================

app.use("/api/airports", airportRoutes);

// =====================================
// WHATSAPP BUSINESS API
// =====================================

app.use("/api/whatsapp", whatsappRoutes);

// =====================================
// CUSTOMER AUTHENTICATION API
// =====================================

app.use("/api/customer", customerAuthRoutes);
app.use("/api/notifications", notificationRoutes);

app.use("/api/newsletter", newsletterRoutes);

app.use(
  "/api/service-applications",
  serviceApplicationRoutes
);

// =====================================
// TRAIN, BUS & HOTEL APIs
// =====================================

app.use("/api/trains", trainRoutes);

app.use("/api/buses", busRoutes);

app.use("/api/hotels", hotelRoutes);

// =====================================
// PHONEPE PAYMENT API
// =====================================

// Webhook URL:
// https://as-tours-backend.onrender.com/api/payments/webhook
//
// Raw body middleware is already registered above.

app.use(
  "/api/payments",
  paymentRoutes
);

// =====================================
// 404 HANDLER
// =====================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// =====================================
// GLOBAL ERROR HANDLER
// =====================================

app.use((error, req, res, next) => {
  console.error(
    "API Error:",
    error.message || error
  );

  if (res.headersSent) {
    return next(error);
  }

  return res.status(
    error.status || 500
  ).json({
    success: false,
    message:
      error.status && error.status < 500
        ? error.message
        : "Internal server error.",
  });
});

// =====================================
// EXCHANGE RATE SCHEDULER
// =====================================

function startExchangeRateScheduler() {
  setInterval(() => {
    updateExchangeRates().catch((error) => {
      console.error(
        "Exchange rate scheduler error:",
        error.message
      );
    });
  }, ONE_DAY_MS);

  console.log(
    "Daily Exchange Rate Scheduler Ready"
  );
}

// =====================================
// DATABASE & SERVER STARTUP
// =====================================

let server;

const startServer = async () => {
  try {
    // 1. BASIC ENVIRONMENT VALIDATION

    if (!process.env.MONGODB_URI) {
      throw new Error(
        "MONGODB_URI is missing in .env file."
      );
    }

    if (!process.env.JWT_SECRET) {
      throw new Error(
        "JWT_SECRET is missing in .env file."
      );
    }

    // 2. PHONEPE CONFIGURATION VALIDATION

    validatePhonePeConfiguration();

    // 3. DATABASE CONNECTION

    await mongoose.connect(
      process.env.MONGODB_URI
    );

    console.log(
      "MongoDB Connected Successfully!"
    );

    // 4. EXCHANGE RATE INITIAL UPDATE

    await updateExchangeRates();

    console.log(
      "Exchange Rate Initial Update Completed"
    );

    startExchangeRateScheduler();

    // 5. AIRPORT MASTER SEED

    if (
      typeof airportRoutes.seedDefaultAirports ===
      "function"
    ) {
      await airportRoutes.seedDefaultAirports();

      console.log(
        "Airport Master Seed Completed"
      );
    } else {
      console.warn(
        "Airport Master Seed Function Not Available"
      );
    }

    console.log(
      "Airport Master Ready"
    );

    // 6. BOOKING EXPIRY SCHEDULER

    startBookingExpiryScheduler();

    console.log(
      "Booking Expiry Scheduler Ready"
    );

    // 7. START HTTP SERVER

    server = app.listen(PORT, () => {
      console.log("");
      console.log(
        "====================================="
      );
      console.log(
        "A S TOURS & TRAVELS BACKEND READY"
      );
      console.log(
        "====================================="
      );

      console.log(
        `Backend running on port ${PORT}`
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
      console.log("Newsletter API Ready");
      console.log("Service Application API Ready");
      console.log("Train API Ready");
      console.log("Bus API Ready");
      console.log("Hotel API Ready");
      console.log("PhonePe Payment API Ready");
      console.log("PhonePe Raw Body Support Ready");
      console.log("PhonePe Environment Validation Ready");

      console.log(
        "====================================="
      );
      console.log("");
    });
  } catch (error) {
    console.error(
      "Server startup failed:",
      error.message
    );

    process.exit(1);
  }
};

// =====================================
// GRACEFUL SHUTDOWN
// =====================================

async function shutdown(signal) {
  console.log(
    `${signal} received. Shutting down server...`
  );

  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    }

    await mongoose.disconnect();

    console.log(
      "Server shutdown completed."
    );

    process.exit(0);
  } catch (error) {
    console.error(
      "Server shutdown error:",
      error.message
    );

    process.exit(1);
  }
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  shutdown("SIGINT");
});

// =====================================
// START APPLICATION
// =====================================

startServer();
