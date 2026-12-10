
const FlightOffer = require("../models/FlightOffer");

// =====================================
// AIRPORT TIMEZONES
// =====================================

const AIRPORT_TIMEZONES = {
  KWI: "Asia/Kuwait",

  DXB: "Asia/Dubai",
  AUH: "Asia/Dubai",
  SHJ: "Asia/Dubai",

  RUH: "Asia/Riyadh",
  DMM: "Asia/Riyadh",
  JED: "Asia/Riyadh",

  DOH: "Asia/Qatar",
  BAH: "Asia/Bahrain",
  MCT: "Asia/Muscat",

  HYD: "Asia/Kolkata",
  BLR: "Asia/Kolkata",
  MAA: "Asia/Kolkata",
  BOM: "Asia/Kolkata",
  DEL: "Asia/Kolkata",
  AMD: "Asia/Kolkata",
  COK: "Asia/Kolkata",
  CCJ: "Asia/Kolkata",
  TRV: "Asia/Kolkata",
  IXE: "Asia/Kolkata",
  CNN: "Asia/Kolkata",
  TRZ: "Asia/Kolkata",

  SIN: "Asia/Singapore",
  KUL: "Asia/Kuala_Lumpur",

  BKK: "Asia/Bangkok",
  DMK: "Asia/Bangkok",
  HKT: "Asia/Bangkok",

  HAN: "Asia/Ho_Chi_Minh",
  SGN: "Asia/Ho_Chi_Minh",
  DAD: "Asia/Ho_Chi_Minh",
};

// =====================================
// LOCAL AIRPORT DATE/TIME TO UTC
// =====================================

function localDateTimeToUTC(value, timezone) {
  if (!value || !timezone) {
    throw new Error("Date, time and timezone are required");
  }

  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
  );

  if (!match) {
    throw new Error("Invalid date/time format");
  }

  const [, yearText, monthText, dayText, hourText, minuteText] =
    match;

  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    throw new Error("Invalid date/time value");
  }

  const dateCheck = new Date(
    Date.UTC(year, month - 1, day)
  );

  if (
    dateCheck.getUTCFullYear() !== year ||
    dateCheck.getUTCMonth() + 1 !== month ||
    dateCheck.getUTCDate() !== day
  ) {
    throw new Error("Invalid calendar date");
  }

  let guess = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute
  );

  for (let i = 0; i < 4; i++) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));

    const values = {};

    parts.forEach((part) => {
      values[part.type] = Number(part.value);
    });

    const representedUTC = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute
    );

    const requestedUTC = Date.UTC(
      year,
      month - 1,
      day,
      hour,
      minute
    );

    const difference = requestedUTC - representedUTC;

    if (difference === 0) break;

    guess += difference;
  }

  return new Date(guess);
}

// =====================================
// DATE RANGE
// departureDate is stored as a date-only
// MongoDB Date value (UTC midnight).
// =====================================

function getAirportDateRange(date, timezone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }

  const [year, month, day] = date.split("-").map(Number);

  const check = new Date(
    Date.UTC(year, month - 1, day)
  );

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  const start = new Date(
    Date.UTC(year, month - 1, day)
  );

  const end = new Date(
    Date.UTC(year, month - 1, day + 1)
  );

  return { start, end };
}

// =====================================
// GET COMPLETE DEPARTURE DATE/TIME
// =====================================

function getDepartureDateTime(flight, timezone) {
  try {
    if (!flight || !flight.departureDate || !flight.departureTime) {
      return null;
    }

    if (!timezone) {
      return null;
    }

    const storedDate = new Date(flight.departureDate);

    if (Number.isNaN(storedDate.getTime())) {
      return null;
    }

    // Admin date input is stored as UTC date-only.
    const year = storedDate.getUTCFullYear();
    const month = String(
      storedDate.getUTCMonth() + 1
    ).padStart(2, "0");
    const day = String(
      storedDate.getUTCDate()
    ).padStart(2, "0");

    const dateString = `${year}-${month}-${day}`;

    const timeMatch = String(flight.departureTime)
      .trim()
      .match(/^(\d{1,2}):(\d{2})$/);

    if (!timeMatch) {
      return null;
    }

    const hour = String(Number(timeMatch[1])).padStart(2, "0");
    const minute = timeMatch[2];

    return localDateTimeToUTC(
      `${dateString}T${hour}:${minute}`,
      timezone
    );
  } catch (error) {
    console.error(
      "Departure DateTime Error:",
      error.message
    );

    return null;
  }
}

// =====================================
// SEARCH FLIGHT OFFERS
// =====================================

async function searchFlightOffers(from, to, date) {
  const fromCode = String(from || "")
    .trim()
    .toUpperCase();

  const toCode = String(to || "")
    .trim()
    .toUpperCase();

  const timezone = AIRPORT_TIMEZONES[fromCode];

  if (!timezone) {
    throw new Error(
      `Timezone not configured for ${fromCode}`
    );
  }

  const range = getAirportDateRange(date, timezone);

  if (!range) {
    throw new Error("Invalid date. Use YYYY-MM-DD.");
  }

  const offers = await FlightOffer.find({
    "fromAirport.code": fromCode,
    "toAirport.code": toCode,
    departureDate: {
      $gte: range.start,
      $lt: range.end,
    },
    offerStatus: "Active",
    availableSeats: { $gt: 0 },
  })
    .sort({ adultFare: 1 })
    .lean();

  const now = new Date();

  const availableOffers = offers.filter((flight) => {
    const departureDateTime = getDepartureDateTime(
      flight,
      timezone
    );

    return (
      departureDateTime &&
      departureDateTime.getTime() > now.getTime() &&
      Number(flight.availableSeats) > 0
    );
  });

  return availableOffers.slice(0, 5);
}

// =====================================
// EXPORTS
// =====================================

module.exports = {
  AIRPORT_TIMEZONES,
  localDateTimeToUTC,
  getAirportDateRange,
  getDepartureDateTime,
  searchFlightOffers,
};
