const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

function formatDisplayDate(v) {
  if (!v) return "-";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kuwait",
  });
}

function formatTimeAmPm(raw) {
  if (!raw) return "-";
  const str = String(raw).trim();

  // Already has AM/PM
  const ampmMatch = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    const hr = String(Number(ampmMatch[1])).padStart(2, "0");
    const min = ampmMatch[2];
    const period = ampmMatch[3].toUpperCase();
    return `${hr}:${min} ${period}`;
  }

  // 24-hour HH:MM format
  const h24Match = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (h24Match) {
    let hour24 = Number(h24Match[1]);
    const minute = h24Match[2];
    if (hour24 >= 0 && hour24 <= 23) {
      const period = hour24 >= 12 ? "PM" : "AM";
      let hour12 = hour24 % 12;
      if (hour12 === 0) hour12 = 12;
      return `${String(hour12).padStart(2, "0")}:${minute} ${period}`;
    }
  }

  return str;
}

function formatMoneyClean(amount, currency = "INR") {
  const num = Number(amount || 0);
  const code = String(currency || "INR").toUpperCase();
  if (code === "KWD") return `KWD ${num.toFixed(2)}`;
  return `${code} ${num.toLocaleString("en-IN")}`;
}

function drawVectorPlane(doc, cx, cy, color) {
  doc.save();
  doc.fillColor(color);
  doc
    .moveTo(cx + 13, cy)
    .lineTo(cx + 4, cy - 2.5)
    .lineTo(cx - 10, cy - 2.5)
    .lineTo(cx - 13, cy - 7)
    .lineTo(cx - 15, cy - 7)
    .lineTo(cx - 13, cy)
    .lineTo(cx - 15, cy + 7)
    .lineTo(cx - 13, cy + 7)
    .lineTo(cx - 10, cy + 2.5)
    .lineTo(cx + 4, cy + 2.5)
    .closePath()
    .fill();
  doc
    .moveTo(cx + 2, cy - 2)
    .lineTo(cx - 5, cy - 12)
    .lineTo(cx - 8, cy - 12)
    .lineTo(cx - 3, cy - 2)
    .closePath()
    .fill();
  doc
    .moveTo(cx + 2, cy + 2)
    .lineTo(cx - 5, cy + 12)
    .lineTo(cx - 8, cy + 12)
    .lineTo(cx - 3, cy + 2)
    .closePath()
    .fill();
  doc.restore();
}

async function generateTicketPdf(booking) {
  const dir = path.join(process.cwd(), "uploads", "tickets");
  fs.mkdirSync(dir, { recursive: true });

  const filePath = path.join(
    dir,
    `${booking.bookingReference || booking._id}.pdf`
  );

  const flight = booking.flight || {};
  const from = flight.fromAirport || {};
  const to = flight.toAirport || {};
  const passengers = Array.isArray(booking.passengers) ? booking.passengers : [];

  const navy = "#0B2545";
  const royal = "#0047B3";
  const gold = "#D97706";
  const slate = "#475569";
  const muted = "#64748B";
  const border = "#CBD5E1";
  const softBg = "#F8FAFC";
  const stripBg = "#EFF6FF";
  const greenBg = "#DCFCE7";
  const greenText = "#15803D";
  const redBg = "#FEE2E2";
  const redText = "#B91C1C";
  const dark = "#0F172A";

  const airportDirectory = {
    HYD: { city: "Hyderabad", airport: "Rajiv Gandhi International Airport" },
    KWI: { city: "Kuwait City", airport: "Kuwait International Airport" },
    BLR: { city: "Bengaluru", airport: "Kempegowda International Airport" },
    MAA: { city: "Chennai", airport: "Chennai International Airport" },
    BOM: { city: "Mumbai", airport: "Chhatrapati Shivaji Maharaj Intl Airport" },
    DEL: { city: "Delhi", airport: "Indira Gandhi International Airport" },
    COK: { city: "Kochi", airport: "Cochin International Airport" },
    CCJ: { city: "Kozhikode", airport: "Calicut International Airport" },
    DXB: { city: "Dubai", airport: "Dubai International Airport" },
    DOH: { city: "Doha", airport: "Hamad International Airport" },
    RUH: { city: "Riyadh", airport: "King Khalid International Airport" },
    MCT: { city: "Muscat", airport: "Muscat International Airport" },
    BAH: { city: "Manama", airport: "Bahrain International Airport" },
  };

  const fromCode = String(from.code || "-").toUpperCase();
  const toCode = String(to.code || "-").toUpperCase();

  const fromInfo = airportDirectory[fromCode] || {};
  const toInfo = airportDirectory[toCode] || {};

  const fromCity = from.city || fromInfo.city || fromCode;
  const fromAirportName =
    from.name || from.airportName || fromInfo.airport || `${fromCity} International Airport`;

  const toCity = to.city || toInfo.city || toCode;
  const toAirportName =
    to.name || to.airportName || toInfo.airport || `${toCity} International Airport`;

  const depTimeFormatted = formatTimeAmPm(flight.departureTime);
  const arrTimeFormatted = formatTimeAmPm(flight.arrivalTime);

  const actualPNR = String(booking.originalAirlinePNR || "").trim().toUpperCase();
  const displayPNR = actualPNR || booking.initialPNR || booking.bookingReference || "-";
  const statusLabel = String(booking.bookingStatus || "Confirmed").toUpperCase();
  const paymentLabel = String(booking.paymentStatus || "Paid").toUpperCase();
  const fareTypeLabel =
    flight.refundable === true || String(flight.fareType || "").toLowerCase() === "refundable"
      ? "REFUNDABLE"
      : "NON-REFUNDABLE";

  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      autoFirstPage: true,
    });

    const stream = fs.createWriteStream(filePath);
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.on("error", reject);
    doc.pipe(stream);

    const L = 32;
    const W = 531;

    function txt(val, x, y, size = 9, color = dark, bold = false, opts = {}) {
      doc
        .fillColor(color)
        .font(bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(size)
        .text(String(val ?? "-"), x, y, opts);
    }

    // 1. TOP BRAND ACCENT BAR
    doc.rect(0, 0, 595, 8).fill(navy);
    doc.rect(0, 8, 595, 3).fill(gold);

    // 2. HEADER (AGENCY NAME, WHATSAPP PHONE & WEBSITE ONLY)
    const logoPath = path.join(
      process.cwd(),
      "..",
      "customer-app",
      "assets",
      "as-logo.png"
    );

    let textStartX = L;
    if (fs.existsSync(logoPath)) {
      doc.roundedRect(L, 22, 50, 50, 8).fillAndStroke("#FFFFFF", border);
      doc.image(logoPath, L + 3, 25, { fit: [44, 44] });
      textStartX = L + 60;
    }

    txt("A S TOURS & TRAVELS", textStartX, 26, 17, navy, true);
    txt("WhatsApp / Support: +91 80190 88995", textStartX, 47, 8.5, slate, true);
    txt("www.astoursandtravels.in", textStartX, 60, 8.5, royal, true);

    txt("ELECTRONIC TICKET", 400, 24, 12, navy, true, {
      width: 163,
      align: "right",
    });
    txt("FLIGHT ITINERARY RECEIPT", 400, 39, 7.5, muted, true, {
      width: 163,
      align: "right",
    });

    const isCancelled = statusLabel === "CANCELLED";
    doc
      .roundedRect(468, 52, 95, 20, 5)
      .fill(isCancelled ? redBg : greenBg);
    txt(statusLabel, 468, 58, 8.5, isCancelled ? redText : greenText, true, {
      width: 95,
      align: "center",
    });

    doc.moveTo(L, 84).lineTo(L + W, 84).lineWidth(1).strokeColor(border).stroke();

    // 3. PNR & BOOKING REFERENCE STRIP
    doc
      .roundedRect(L, 94, W, 52, 7)
      .fillAndStroke(actualPNR ? "#F0FDF4" : stripBg, actualPNR ? "#86EFAC" : "#BFDBFE");

    txt(
      actualPNR ? "AIRLINE PNR" : "AGENCY REFERENCE",
      L + 14,
      103,
      7.5,
      actualPNR ? greenText : royal,
      true
    );
    txt(displayPNR, L + 14, 117, 17, actualPNR ? "#14532D" : navy, true);

    doc.moveTo(L + 185, 102).lineTo(L + 185, 138).strokeColor(border).stroke();

    txt("BOOKING REFERENCE", L + 200, 103, 7.5, muted, true);
    txt(booking.bookingReference || "-", L + 200, 119, 10.5, dark, true, {
      width: 175,
    });

    doc.moveTo(L + 385, 102).lineTo(L + 385, 138).strokeColor(border).stroke();

    txt("ISSUED DATE", L + 400, 103, 7.5, muted, true);
    txt(formatDisplayDate(booking.createdAt || new Date()), L + 400, 117, 9.5, dark, true);
    txt(`Cabin Class: ${flight.travelClass || "Economy"}`, L + 400, 131, 7.5, slate);

    // 4. FLIGHT ITINERARY DETAILS (WITH AIRPORT FULL NAME & AM/PM TIMINGS)
    doc.roundedRect(L, 158, W, 23, 4).fill(navy);
    txt("FLIGHT ITINERARY DETAILS", L + 12, 165, 9, "#FFFFFF", true);

    doc.roundedRect(L, 181, W, 134, 6).fillAndStroke("#FFFFFF", border);

    doc.rect(L + 1, 182, W - 2, 25).fill("#F1F5F9");
    const airlineTitle = `${flight.airline || flight.airlineName || "Airline"}   |   ${
      flight.flightNumber || "-"
    }`;
    txt(airlineTitle, L + 14, 190, 10, navy, true);

    const tripBadge =
      flight.flightType === "Transit" && Array.isArray(flight.transitAirports) && flight.transitAirports.length
        ? `Transit via ${flight.transitAirports.join(", ")}`
        : flight.flightType || "Non-Stop";
    txt(
      `${tripBadge}   |   Check-in: ${flight.checkInBaggage || "30 KG"}   |   Cabin: ${
        flight.cabinBaggage || "7 KG"
      }`,
      L + 220,
      191,
      8,
      slate,
      true,
      { width: 298, align: "right" }
    );

    // Departure Column
    txt("DEPARTURE", L + 15, 215, 7.5, muted, true);
    txt(`${fromCode}  -  ${fromCity}`, L + 15, 227, 13, navy, true, { width: 185 });
    txt(fromAirportName, L + 15, 243, 8, slate, true, { width: 185 });
    txt(
      `${depTimeFormatted}  (${formatDisplayDate(flight.departureDate)})`,
      L + 15,
      268,
      9.5,
      royal,
      true,
      { width: 185 }
    );

    // Vector Plane Path
    const lineStart = L + 206;
    const lineEnd = L + 325;
    const midX = (lineStart + lineEnd) / 2;
    const midY = 242;

    doc
      .moveTo(lineStart, midY)
      .lineTo(midX - 18, midY)
      .dash(3, { space: 2 })
      .lineWidth(1.2)
      .strokeColor(royal)
      .stroke()
      .undash();
    doc
      .moveTo(midX + 18, midY)
      .lineTo(lineEnd, midY)
      .dash(3, { space: 2 })
      .lineWidth(1.2)
      .strokeColor(royal)
      .stroke()
      .undash();

    doc.circle(lineStart, midY, 3).fill(royal);
    doc.circle(lineEnd, midY, 3).fill(royal);
    drawVectorPlane(doc, midX, midY, royal);

    txt(flight.travelClass || "Economy", lineStart, 258, 8, muted, true, {
      width: lineEnd - lineStart,
      align: "center",
    });

    // Arrival Column
    txt("ARRIVAL", L + 332, 215, 7.5, muted, true, { width: 184, align: "right" });
    txt(`${toCode}  -  ${toCity}`, L + 332, 227, 13, navy, true, { width: 184, align: "right" });
    txt(toAirportName, L + 332, 243, 8, slate, true, { width: 184, align: "right" });
    txt(
      `${arrTimeFormatted}  (${formatDisplayDate(flight.arrivalDate || flight.departureDate)})`,
      L + 332,
      268,
      9.5,
      royal,
      true,
      { width: 184, align: "right" }
    );

    // 5. PASSENGER DETAILS TABLE
    const paxHeaderY = 327;
    doc.roundedRect(L, paxHeaderY, W, 23, 4).fill(navy);
    txt("PASSENGER DETAILS", L + 12, paxHeaderY + 7, 9, "#FFFFFF", true);

    const colHeaderY = paxHeaderY + 23;
    doc.rect(L, colHeaderY, W, 22).fillAndStroke("#F1F5F9", border);
    txt("#", L + 12, colHeaderY + 7, 7.5, slate, true);
    txt("PASSENGER NAME", L + 36, colHeaderY + 7, 7.5, slate, true);
    txt("TYPE", L + 240, colHeaderY + 7, 7.5, slate, true);
    txt("PASSPORT NO.", L + 305, colHeaderY + 7, 7.5, slate, true);
    txt("DATE OF BIRTH", L + 400, colHeaderY + 7, 7.5, slate, true);
    txt("STATUS", L + 475, colHeaderY + 7, 7.5, slate, true);

    let rowY = colHeaderY + 22;
    const rowH = 26;
    const maxRows = Math.min(passengers.length, 8);

    for (let i = 0; i < maxRows; i++) {
      const p = passengers[i];
      const fullName = `${p.firstName || ""} ${p.lastName || ""}`.trim().toUpperCase();
      doc
        .rect(L, rowY, W, rowH)
        .fillAndStroke(i % 2 === 0 ? "#FFFFFF" : softBg, border);

      txt(String(i + 1), L + 12, rowY + 8, 8.5, dark, true);
      txt(fullName || "-", L + 36, rowY + 8, 8.5, navy, true, { width: 195 });
      txt(String(p.passengerType || "Adult").toUpperCase(), L + 240, rowY + 8, 8, slate, true);
      txt(String(p.passportNumber || "-").toUpperCase(), L + 305, rowY + 8, 8.5, dark, true);
      txt(formatDisplayDate(p.dob), L + 400, rowY + 8, 8, slate);
      txt(actualPNR ? "ISSUED" : "CONFIRMED", L + 475, rowY + 8, 7.5, greenText, true);
      rowY += rowH;
    }

    // 6. FULL-WIDTH FARE & TICKET SUMMARY BAR
    const fareBarY = Math.max(rowY + 16, 498);
    doc.roundedRect(L, fareBarY, W, 52, 6).fillAndStroke(stripBg, "#BFDBFE");

    txt("TICKET FARE TYPE", L + 14, fareBarY + 10, 7.5, muted, true);
    const isRef = fareTypeLabel === "REFUNDABLE";
    doc
      .roundedRect(L + 14, fareBarY + 24, 108, 18, 4)
      .fill(isRef ? greenBg : redBg);
    txt(fareTypeLabel, L + 14, fareBarY + 29, 8, isRef ? greenText : redText, true, {
      width: 108,
      align: "center",
    });

    doc.moveTo(L + 142, fareBarY + 8).lineTo(L + 142, fareBarY + 44).strokeColor(border).stroke();

    txt("PASSENGER SUMMARY", L + 156, fareBarY + 10, 7.5, muted, true);
    txt(
      `${booking.adults || 0} Adult, ${booking.children || 0} Child, ${booking.infants || 0} Infant`,
      L + 156,
      fareBarY + 24,
      8.5,
      dark,
      true
    );
    txt(`Payment Status: ${paymentLabel}`, L + 156, fareBarY + 37, 7.5, greenText, true);

    doc.moveTo(L + 345, fareBarY + 8).lineTo(L + 345, fareBarY + 44).strokeColor(border).stroke();

    txt("TOTAL AMOUNT PAID", L + 360, fareBarY + 10, 7.5, royal, true, {
      width: 155,
      align: "right",
    });
    txt(
      formatMoneyClean(booking.totalFare, booking.currency),
      L + 360,
      fareBarY + 24,
      16,
      navy,
      true,
      { width: 155, align: "right" }
    );

    // 7. FULL-WIDTH TRAVEL GUIDELINES & REFUND / CHECK-IN RULES
    const rulesY = fareBarY + 64;
    doc.roundedRect(L, rulesY, W, 23, 4).fill(navy);
    txt("FARE RULES & IMPORTANT TRAVEL GUIDELINES", L + 12, rulesY + 7, 9, "#FFFFFF", true);

    const rulesBoxY = rulesY + 23;
    doc.roundedRect(L, rulesBoxY, W, 112, 6).fillAndStroke(softBg, border);

    const rules = [
      `1. Airport Reporting Time: Passengers must report at the airline check-in counter at least 4 hours prior to international departure (2 hours for domestic). Check-in counters close 60 minutes before departure.`,
      `2. Refund & Date Change Policy: This ticket is ${fareTypeLabel}. Cancellation is non-refundable once issued. Date/flight changes (if permitted by airline) are subject to airline reissue fees + fare difference.`,
      `3. Travel Documents: Carry original passport valid for at least 6 months from arrival date, valid Visa / OKTB (Ok To Board), and a printed copy of this E-Ticket.`,
      `4. Baggage Allowance: Free baggage is strictly limited to ${flight.checkInBaggage || "30 KG"} Check-in and ${flight.cabinBaggage || "7 KG"} Cabin baggage per passenger. Power banks & lithium batteries are strictly prohibited in check-in luggage.`,
    ];

    let ry = rulesBoxY + 10;
    rules.forEach((ruleText) => {
      txt(ruleText, L + 14, ry, 7.8, slate, false, { width: W - 28, lineGap: 1.5 });
      ry += 25;
    });

    // 8. CLEAN CENTERED FOOTER
    const footerY = 768;
    doc.moveTo(L, footerY).lineTo(L + W, footerY).strokeColor(border).stroke();
    txt("A S TOURS & TRAVELS — AUTHORIZED TRAVEL AGENCY", L, footerY + 11, 9, navy, true, {
      width: W,
      align: "center",
    });
    txt(
      "WhatsApp Support: +91 80190 88995  |  info@astoursandtravels.in  |  www.astoursandtravels.in",
      L,
      footerY + 25,
      8,
      slate,
      true,
      { width: W, align: "center" }
    );
    txt(
      "Thank you for choosing A S Tours & Travels. Have a safe and pleasant journey!",
      L,
      footerY + 38,
      7.5,
      muted,
      false,
      { width: W, align: "center" }
    );

    doc.end();
  });

  return filePath;
}

module.exports = { generateTicketPdf };
