const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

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
  const passengers = booking.passengers || [];

  const navy = "#12345A";
  const blue = "#1769AA";
  const gray = "#555555";
  const border = "#BFC7D0";

  const date = (v) => {
    if (!v) return "-";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) :
      d.toLocaleDateString("en-GB", {
        day: "2-digit", month: "short", year: "numeric",
        timeZone: "Asia/Kuwait"
      });
  };

  const airportNames = { KWI: "KUWAIT CITY", HYD: "HYDERABAD" };
  const fromName = from.city || from.name || airportNames[from.code] || from.code || "-";
  const toName = to.city || to.name || airportNames[to.code] || to.code || "-";

  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 25, bottom: 25, left: 25, right: 25 }
    });

    const stream = fs.createWriteStream(filePath);
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.on("error", reject);
    doc.pipe(stream);

    const W = 545;
    const left = 25;

    function heading(t, y) {
      doc.rect(left, y, W, 27).fill("#EEEEEE");
      doc.fillColor("#111111").font("Helvetica-Bold").fontSize(11)
        .text(t, left + 8, y + 8);
    }

    function cell(x, y, w, h, value, bold = false, size = 9) {
      doc.rect(x, y, w, h).lineWidth(0.8).strokeColor("#222222").stroke();
      doc.fillColor("#111111")
        .font(bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(size)
        .text(String(value || "-"), x + 5, y + 7, {
          width: w - 10,
          height: h - 10,
          ellipsis: true
        });
    }

    // E-RECEIPT HEADER
    doc.fillColor("#111111").font("Helvetica-Bold").fontSize(16)
      .text("Your e-receipt", left, 30);

    doc.fillColor(gray).font("Helvetica").fontSize(9)
      .text(`Booked On : ${new Date(booking.createdAt || Date.now()).toLocaleString("en-IN", { timeZone: "Asia/Kuwait" })}`,
        330, 33, { width: 240, align: "right" });

    doc.moveTo(left, 55).lineTo(570, 55)
      .strokeColor(border).stroke();

    // BOOKING INFORMATION
    doc.rect(left, 68, W, 105).fill("#F3F3F3");

    const logoPath = path.join(
      process.cwd(), "..", "customer-app", "assets", "as-logo.png"
    );

    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, 35, 88, { fit: [55, 55] });
    }

    doc.fillColor(navy).font("Helvetica-Bold").fontSize(12)
      .text("A S TOURS & TRAVELS", 100, 91);

    doc.fillColor(gray).font("Helvetica").fontSize(8)
      .text("Your Journey, Our Responsibility", 100, 109);

    doc.font("Helvetica-Bold").fontSize(9)
      .text("Customer Support: 8019088995", 100, 137);

    doc.fillColor("#111111").font("Helvetica-Bold").fontSize(10)
      .text(`BOOKING REFERENCE: ${booking.bookingReference || "-"}`,
        340, 82, { width: 215, align: "right" });

    doc.fontSize(9)
      .text(`AIRLINE PNR: ${flight.airlinePnr || booking.airlinePnr || "-"}`,
        340, 105, { width: 215, align: "right" });

    doc.fontSize(9)
      .text(`TICKET STATUS: ${booking.bookingStatus || "Pending"}`,
        340, 128, { width: 215, align: "right" });

    doc.fontSize(8)
      .text(`CLASS: ${flight.travelClass || "Economy"}`,
        340, 148, { width: 215, align: "right" });

    // FLIGHT DETAILS
    heading("Flight Details", 188);

    doc.fillColor(gray).font("Helvetica").fontSize(8)
      .text("Based on 24-hour clock.", 420, 196, {
        width: 140, align: "right"
      });

    const cols = [55, 75, 100, 125, 105, 85];
    const labels = [
      "Flight No", "Origin", "Destination",
      "Dep. Date / Time", "Arrival Date / Time", "Operated By"
    ];

    let x = left + 5;
    labels.forEach((v, i) => {
      cell(x, 220, cols[i], 35, v, false, 8);
      x += cols[i];
    });

    const flightValues = [
      flight.flightNumber,
      `${from.code || "-"} (${fromName})`,
      `${to.code || "-"} (${toName})`,
      `${date(flight.departureDate)} ${flight.departureTime || ""}`,
      `${date(flight.arrivalDate)} ${flight.arrivalTime || ""}`,
      flight.airline || flight.airlineName
    ];

    x = left + 5;
    flightValues.forEach((v, i) => {
      cell(x, 255, cols[i], 43, v, true, 8);
      x += cols[i];
    });

    // PASSENGER DETAILS
    heading("Passenger Details", 315);

    doc.fillColor("#111111").font("Helvetica-Bold").fontSize(9)
      .text(`Customer Contact No: ${booking.customerWhatsApp || "8019088995"}`,
        300, 324, { width: 260, align: "right" });

    const paxCols = [125, 65, 65, 95, 75, 65, 55];
    const paxLabels = [
      "Passenger Name", "Type", "Flight No", "Passport No",
      "DOB", "Baggage", "Status"
    ];

    x = left + 5;
    paxLabels.forEach((v, i) => {
      cell(x, 350, paxCols[i], 38, v, false, 8);
      x += paxCols[i];
    });

    let py = 388;
    passengers.forEach((p) => {
      const vals = [
        `${p.firstName || ""} ${p.lastName || ""}`.trim(),
        p.passengerType || "Adult",
        flight.flightNumber,
        p.passportNumber,
        date(p.dob),
        flight.checkInBaggage || "-",
        booking.bookingStatus || "Pending"
      ];

      x = left + 5;
      vals.forEach((v, i) => {
        cell(x, py, paxCols[i], 42, v, true, 7.5);
        x += paxCols[i];
      });
      py += 42;
    });

    // FARE DETAILS
    const fareY = Math.max(py + 15, 465);
    heading("Fare Details", fareY);

    const totalY = fareY + 35;

    doc.rect(left + 5, totalY, W - 10, 48)
      .fillAndStroke("#F0F3F7", border);

    doc.fillColor("#111111").font("Helvetica").fontSize(10)
      .text("Total Amount", left + 15, totalY + 17);

    doc.fillColor(navy).font("Helvetica-Bold").fontSize(12)
      .text(`${booking.currency || "INR"} ${booking.totalFare || 0}`,
        360, totalY + 15, { width: 190, align: "right" });

    doc.fillColor(gray).font("Helvetica").fontSize(8)
      .text(`Payment Reference: ${booking.paymentTransactionId || "Not Provided"}`,
        left + 10, totalY + 58);

    // RULES AND REGULATIONS
    const rulesY = totalY + 75;
    heading("Rules and Regulations", rulesY);

    const rules = [
      "Please arrive at the airport well before your scheduled departure.",
      "Carry a valid passport, visa and all required travel documents.",
      "Check airline baggage allowance before travelling.",
      "Boarding gates and flight timings may change. Confirm with the airline.",
      "Passenger names and travel dates should match the passport.",
      "Baggage and check-in rules are subject to the operating airline.",
      "For changes or assistance, contact A S Tours & Travels."
    ];

    let ry = rulesY + 38;
    rules.forEach((rule) => {
      doc.circle(left + 12, ry + 4, 1.5).fill("#111111");
      doc.fillColor("#222222").font("Helvetica").fontSize(7.5)
        .text(rule, left + 20, ry, { width: W - 35 });
      ry += 17;
    });

    doc.moveTo(left, 770).lineTo(570, 770)
      .strokeColor(border).stroke();

    doc.fillColor(navy).font("Helvetica-Bold").fontSize(9)
      .text("A S TOURS & TRAVELS", left, 779, {
        width: W, align: "center"
      });

    doc.fillColor(gray).font("Helvetica").fontSize(7)
      .text("Agency-generated booking receipt. Not an airline-issued ticket.",
        left, 793, { width: W, align: "center" });

    doc.end();
  });

  return filePath;
}

module.exports = { generateTicketPdf };
