const fs = require("fs");
const crypto = require("crypto");
const { transporter } = require("../config/email");
const { generateTicketPdf } = require("./ticketPdf");

function generateDuplicatePNR() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "AS";
  const bytes = crypto.randomBytes(4);
  for (let i = 0; i < 4; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function normalizeWhatsAppNumber(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 10) digits = "91" + digits;
  return digits;
}

function formatFlightSummary(booking) {
  const f = booking.flight || {};
  const from = f.fromAirport?.code || "-";
  const to = f.toAirport?.code || "-";
  const airline = f.airline || "Flight";
  const flightNo = f.flightNumber || "";
  const depDate = f.departureDate
    ? new Date(f.departureDate).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kuwait",
      })
    : "-";
  const depTime = f.departureTime || "";
  return { from, to, airline, flightNo, depDate, depTime };
}

async function sendTicketEmail(booking, pdfPath, stage) {
  if (!booking.customerEmail || !process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) {
    return { sent: false, reason: "Email config or customer email missing" };
  }

  const { from, to, airline, flightNo, depDate, depTime } = formatFlightSummary(booking);
  const isFinal = stage === 2;
  const pnrLabel = isFinal ? "Original Airline PNR" : "Provisional Agency PNR";
  const pnrValue = isFinal
    ? booking.originalAirlinePNR
    : booking.initialPNR || booking.bookingReference;

  const subject = isFinal
    ? `Final E-Ticket Issued (Airline PNR: ${pnrValue}) - ${booking.bookingReference} | A S Tours & Travels`
    : `Booking Confirmed & Provisional Ticket (Ref: ${booking.bookingReference}) | A S Tours & Travels`;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      <div style="background:#002B80;color:#fff;padding:20px;">
        <h2 style="margin:0;">A S TOURS & TRAVELS</h2>
        <p style="margin:4px 0 0;color:#FFD600;font-size:13px;">WhatsApp / Support: +91 80190 88995 | www.astoursandtravels.in</p>
      </div>
      <div style="padding:20px;color:#0f172a;">
        <h3 style="margin-top:0;color:${isFinal ? "#15803d" : "#0047B3"};">
          ${isFinal ? "Final Airline E-Ticket Issued!" : "Booking Confirmed - Provisional Ticket Issued!"}
        </h3>
        <p style="font-size:14px;line-height:1.6;">
          ${
            isFinal
              ? "Your airline ticket has been issued with your <b>Original Airline PNR</b>. Please find your final E-Ticket PDF attached."
              : "Your booking is confirmed with a <b>Provisional Agency PNR</b> and the itinerary PDF is attached. Once your airline ticket is issued, you will automatically receive your final E-Ticket with Original Airline PNR."
          }
        </p>
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:14px;margin:16px 0;">
          <p style="margin:4px 0;"><b>Booking Reference:</b> ${booking.bookingReference}</p>
          <p style="margin:4px 0;"><b>${pnrLabel}:</b> <span style="font-size:16px;color:#002B80;">${pnrValue}</span></p>
          <p style="margin:4px 0;"><b>Route:</b> ${from} &rarr; ${to}</p>
          <p style="margin:4px 0;"><b>Flight:</b> ${airline} ${flightNo}</p>
          <p style="margin:4px 0;"><b>Departure:</b> ${depDate} ${depTime}</p>
          <p style="margin:4px 0;"><b>Total Fare:</b> ${booking.currency || "INR"} ${booking.totalFare}</p>
        </div>
        <p style="font-size:12px;color:#64748b;">WhatsApp Support: +91 80190 88995 | www.astoursandtravels.in</p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: `"A S Tours & Travels" <${process.env.EMAIL_USER}>`,
    to: booking.customerEmail,
    subject,
    html,
    attachments:
      pdfPath && fs.existsSync(pdfPath)
        ? [
            {
              filename: `${booking.bookingReference}-${isFinal ? "FINAL-ETICKET" : "PROVISIONAL"}.pdf`,
              path: pdfPath,
            },
          ]
        : [],
  });
  return { sent: true };
}

async function sendTemplateFallback(baseUrl, token, to, booking, stage) {
  const templateName = String(process.env.WHATSAPP_TEMPLATE_NAME || "").trim();
  const templateLang = String(process.env.WHATSAPP_TEMPLATE_LANG || "en_US").trim();
  if (!templateName) return false;

  const { from, to: toCode } = formatFlightSummary(booking);
  const isFinal = stage === 2;
  const pnrValue = isFinal
    ? booking.originalAirlinePNR
    : booking.initialPNR || booking.bookingReference;
  const pnrType = isFinal ? "Airline PNR" : "Provisional PNR";

  const res = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: templateName,
        language: { code: templateLang },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: `${booking.bookingReference} (${from}->${toCode})` },
              { type: "text", text: pnrValue },
              { type: "text", text: pnrType },
            ],
          },
        ],
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (res.ok) {
    console.log("[WhatsApp] Template message sent to", to);
    return true;
  }
  console.warn("[WhatsApp] Template send failed:", JSON.stringify(data));
  return false;
}

async function sendTicketWhatsApp(booking, pdfPath, stage) {
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const version = String(process.env.WHATSAPP_API_VERSION || "v20.0").trim();
  const to = normalizeWhatsAppNumber(booking.customerWhatsApp || booking.customerPhone);

  if (!token || !phoneId || !to) {
    return { sent: false, reason: "WhatsApp config or phone missing" };
  }

  const { from, to: toCode, airline, flightNo, depDate, depTime } = formatFlightSummary(booking);
  const isFinal = stage === 2;
  const pnrValue = isFinal
    ? booking.originalAirlinePNR
    : booking.initialPNR || booking.bookingReference;

  const caption = isFinal
    ? `FINAL E-TICKET ISSUED - A S TOURS & TRAVELS\n\nOriginal Airline PNR: ${pnrValue}\nBooking Ref: ${booking.bookingReference}\nRoute: ${from} -> ${toCode}\nFlight: ${airline} ${flightNo}\nDate: ${depDate} ${depTime}\n\nSupport: +91 80190 88995 | www.astoursandtravels.in`
    : `BOOKING CONFIRMED - A S TOURS & TRAVELS\n\nProvisional PNR: ${pnrValue}\nBooking Ref: ${booking.bookingReference}\nRoute: ${from} -> ${toCode}\nFlight: ${airline} ${flightNo}\nDate: ${depDate} ${depTime}\n\nOriginal Airline PNR E-Ticket will be sent automatically once issued.\nSupport: +91 80190 88995 | www.astoursandtravels.in`;

  const baseUrl = `https://graph.facebook.com/${version}/${phoneId}`;

  if (pdfPath && fs.existsSync(pdfPath)) {
    try {
      const pdfBuffer = fs.readFileSync(pdfPath);
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append(
        "file",
        new Blob([pdfBuffer], { type: "application/pdf" }),
        `${booking.bookingReference}-${isFinal ? "ETICKET" : "PROVISIONAL"}.pdf`
      );

      const uploadRes = await fetch(`${baseUrl}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const uploadData = await uploadRes.json();

      if (uploadRes.ok && uploadData?.id) {
        const docRes = await fetch(`${baseUrl}/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to,
            type: "document",
            document: {
              id: uploadData.id,
              filename: `${booking.bookingReference}-${isFinal ? "FINAL-ETICKET" : "PROVISIONAL"}.pdf`,
              caption,
            },
          }),
        });
        if (docRes.ok) {
          console.log("[WhatsApp] PDF document sent to", to);
          return { sent: true, mode: "document" };
        }
      }
    } catch (mediaErr) {
      console.error("[WhatsApp] PDF upload/send error:", mediaErr.message);
    }
  }

  const textRes = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: caption },
    }),
  });

  if (textRes.ok) {
    console.log("[WhatsApp] Text message sent to", to);
    return { sent: true, mode: "text" };
  }

  const textErr = await textRes.json().catch(() => ({}));
  console.warn("[WhatsApp] Session message blocked/failed:", JSON.stringify(textErr));

  const tplOk = await sendTemplateFallback(baseUrl, token, to, booking, stage);
  if (tplOk) return { sent: true, mode: "template" };

  return {
    sent: false,
    reason: textErr?.error?.message || "Customer outside 24h window & no approved template set",
  };
}

async function deliverTicket(booking, stage) {
  if (!booking.initialPNR) {
    booking.initialPNR = generateDuplicatePNR();
  }

  const pdfPath = await generateTicketPdf(booking);
  booking.ticketPdfPath = pdfPath;
  booking.ticketPdfGeneratedAt = new Date();

  const delivery = {
    stage,
    pdfGenerated: true,
    emailSent: false,
    whatsappSent: false,
    errors: [],
  };

  try {
    const emailRes = await sendTicketEmail(booking, pdfPath, stage);
    delivery.emailSent = !!emailRes.sent;
    if (emailRes.sent) booking.ticketSentOnEmail = true;
    else if (emailRes.reason) delivery.errors.push(`Email: ${emailRes.reason}`);
  } catch (err) {
    console.error("Ticket Email Error:", err.message);
    delivery.errors.push(`Email: ${err.message}`);
  }

  try {
    const waRes = await sendTicketWhatsApp(booking, pdfPath, stage);
    delivery.whatsappSent = !!waRes.sent;
    if (waRes.sent) booking.ticketSentOnWhatsApp = true;
    else if (waRes.reason) delivery.errors.push(`WhatsApp: ${waRes.reason}`);
  } catch (err) {
    console.error("Ticket WhatsApp Error:", err.message);
    delivery.errors.push(`WhatsApp: ${err.message}`);
  }

  if (stage === 1) booking.stage1DeliveredAt = new Date();
  if (stage === 2) booking.stage2DeliveredAt = new Date();

  await booking.save();
  return delivery;
}

module.exports = { generateDuplicatePNR, deliverTicket };
