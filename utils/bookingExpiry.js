
const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const FlightOffer = require("../models/FlightOffer");

let expiryTimer = null;
let isRunning = false;

// =====================================
// EXPIRE ONE PENDING BOOKING
// =====================================

async function expireBooking(bookingId) {
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const now = new Date();

      // Only one process can cancel and restore this booking.
      const booking = await Booking.findOneAndUpdate(
        {
          _id: bookingId,
          bookingStatus: "Pending",
          pendingExpiresAt: { $lte: now },
          seatsRestoredAt: null,
        },
        {
          $set: {
            bookingStatus: "Cancelled",
            pendingExpiresAt: null,
            seatsRestoredAt: now,
          },
        },
        {
          new: true,
          session,
        }
      );

      // Already confirmed, cancelled, or processed.
      if (!booking) return;

      const seatsToRestore =
        Number(booking.adults || 0) +
        Number(booking.children || 0);

      if (seatsToRestore > 0 && booking.flightOfferId) {
        const restoreResult = await FlightOffer.updateOne(
          { _id: booking.flightOfferId },
          {
            $inc: {
              availableSeats: seatsToRestore,
            },
          },
          { session }
        );

        if (restoreResult.matchedCount === 0) {
          console.error(
            "Expired booking flight offer not found:",
            booking.flightOfferId
          );
        }
      }

      console.log(
        `Booking ${booking.bookingReference || booking._id} expired. ${seatsToRestore} seats restored.`
      );
    });
  } finally {
    await session.endSession();
  }
}

// =====================================
// CHECK EXPIRED BOOKINGS
// =====================================

async function processExpiredBookings() {
  if (isRunning) return;

  if (mongoose.connection.readyState !== 1) {
    return;
  }

  isRunning = true;

  try {
    const now = new Date();

    const expiredBookings = await Booking.find({
      bookingStatus: "Pending",
      pendingExpiresAt: {
        $ne: null,
        $lte: now,
      },
      seatsRestoredAt: null,
    })
      .select("_id")
      .limit(100)
      .lean();

    for (const booking of expiredBookings) {
      try {
        await expireBooking(booking._id);
      } catch (error) {
        console.error(
          `Booking expiry failed for ${booking._id}:`,
          error.message
        );
      }
    }
  } catch (error) {
    console.error("Booking Expiry Scheduler Error:", error);
  } finally {
    isRunning = false;
  }
}

// =====================================
// START SCHEDULER
// =====================================

function startBookingExpiryScheduler() {
  if (expiryTimer) {
    console.log("Booking expiry scheduler is already running.");
    return;
  }

  console.log("Booking expiry scheduler started.");

  // Run immediately after database connection.
  processExpiredBookings().catch((error) => {
    console.error("Initial booking expiry check failed:", error);
  });

  // Check every 15 seconds.
  expiryTimer = setInterval(() => {
    processExpiredBookings().catch((error) => {
      console.error("Booking expiry check failed:", error);
    });
  }, 15000);

  if (typeof expiryTimer.unref === "function") {
    expiryTimer.unref();
  }
}

module.exports = {
  startBookingExpiryScheduler,
  processExpiredBookings,
};
