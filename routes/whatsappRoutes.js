const express = require("express");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const FlightOffer = require("../models/FlightOffer");
const Booking = require("../models/Booking");
const WhatsAppPreference = require("../models/WhatsAppPreference");
const Airport = require("../models/Airport");
const { generateTicketPdf } = require("../utils/ticketPdf");
const { searchFlightOffers } = require("../utils/flightOfferSearch");

const router = express.Router();

const API = process.env.WHATSAPP_API_VERSION || "v25.0";
const sessions = new Map();
const seen = new Map();

const PASS_DIR = path.join(process.cwd(), "uploads", "passports");

const FIELDS = [
  ["title", "Title (MR / MRS / MS / MASTER / MISS)"],
  ["gender", "Gender (Male / Female)"],
  ["firstName", "First / Given Name"],
  ["lastName", "Last Name / Surname"],
  ["dob", "Date of Birth (DD-MM-YYYY or YYYY-MM-DD)"],
  ["passportNumber", "Passport Number"],
  ["passportIssueDate", "Passport Issue Date (DD-MM-YYYY or YYYY-MM-DD)"],
  ["passportExpiryDate", "Passport Expiry Date (DD-MM-YYYY or YYYY-MM-DD)"]
];
// -------------------- SESSION --------------------

function put(phone, data) {
  sessions.set(phone, {
    ...data,
    updatedAt: Date.now()
  });
}

function get(phone) {
  const s = sessions.get(phone);

  if (!s) return null;

  if (Date.now() - s.updatedAt > 30 * 60 * 1000) {
    sessions.delete(phone);
    return null;
  }

  return s;
}

// -------------------- COMMON --------------------

function normalizeDate(value) {
  const v = String(value || "").trim();
  let iso = v;

  const m = v.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) iso = `${m[3]}-${m[2]}-${m[1]}`;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(iso + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

function dateOK(value) {
  return Boolean(normalizeDate(value));
}

function languagePrompt() {
  return (
    "*A S Tours & Travels - భాషను ఎంచుకోండి* ❤️\n\n" +
    "మీ భాషను ఎంచుకోండి / Select your language:\n\n" +
    "1. తెలుగు (Telugu)\n" +
    "2. English\n" +
    "3. हिंदी (Hindi)\n" +
    "4. தமிழ் (Tamil)\n" +
    "5. മലയാളം (Malayalam)\n" +
    "6. ಕನ್ನಡ (Kannada)\n\n" +
    "1 నుండి 6 వరకు నంబర్ పంపండి."
  );
}

function menu(lang = "en") {
  const menus = {
    en: "Please select an option:\n\n1. 🌐 Language Selection\n2. ✈️ Flights\n3. 🏨 Hotels\n4. 🌴 Holiday Packages\n5. 🕋 Umrah Packages\n6. 🛂 Visa Services\n7. 👨‍💼 Contact to Agent\n\nReply with a number (1-7).",
    hi: "कृपया एक विकल्प चुनें:\n\n1. 🌐 भाषा चुनें\n2. ✈️ फ्लाइट्स\n3. 🏨 होटल\n4. 🌴 हॉलिडे पैकेज\n5. 🕋 उमराह पैकेज\n6. 🛂 वीज़ा सेवाएं\n7. 👨‍💼 एजेंट से संपर्क करें\n\n1 से 7 तक नंबर भेजें।",
    te: "దయచేసి ఒక ఆప్షన్ ఎంచుకోండి:\n\n1. 🌐 భాషను ఎంచుకోండి\n2. ✈️ విమాన టికెట్లు\n3. 🏨 హోటల్స్\n4. 🌴 హాలిడే ప్యాకేజీలు\n5. 🕋 ఉమ్రా ప్యాకేజీలు\n6. 🛂 వీసా సేవలు\n7. 👨‍💼 ఏజెంట్‌ను సంప్రదించండి\n\n1 నుండి 7 వరకు నంబర్ పంపండి.",
    ta: "ஒரு விருப்பத்தைத் தேர்ந்தெடுக்கவும்:\n\n1. 🌐 மொழியைத் தேர்ந்தெடுக்கவும்\n2. ✈️ விமான டிக்கெட்டுகள்\n3. 🏨 ஹோட்டல்கள்\n4. 🌴 விடுமுறை தொகுப்புகள்\n5. 🕋 உம்ரா தொகுப்புகள்\n6. 🛂 விசா சேவைகள்\n7. 👨‍💼 முகவரைத் தொடர்பு கொள்ளவும்\n\n1 முதல் 7 வரை எண்ணை அனுப்பவும்.",
    ml: "ഒരു ഓപ്ഷൻ തിരഞ്ഞെടുക്കുക:\n\n1. 🌐 ഭാഷ തിരഞ്ഞെടുക്കുക\n2. ✈️ വിമാന ടിക്കറ്റുകൾ\n3. 🏨 ഹോട്ടലുകൾ\n4. 🌴 ഹോളിഡേ പാക്കേജുകൾ\n5. 🕋 ഉംറ പാക്കേജുകൾ\n6. 🛂 വിസ സേവനങ്ങൾ\n7. 👨‍💼 ഏജന്റിനെ ബന്ധപ്പെടുക\n\n1 മുതൽ 7 വരെ നമ്പർ അയയ്ക്കുക.",
    kn: "ದಯವಿಟ್ಟು ಒಂದು ಆಯ್ಕೆಯನ್ನು ಆರಿಸಿ:\n\n1. 🌐 ಭಾಷೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ\n2. ✈️ ವಿಮಾನ ಟಿಕೆಟ್‌ಗಳು\n3. 🏨 ಹೋಟೆಲ್‌ಗಳು\n4. 🌴 ರಜಾ ಪ್ಯಾಕೇಜ್‌ಗಳು\n5. 🕋 ಉಮ್ರಾ ಪ್ಯಾಕೇಜ್‌ಗಳು\n6. 🛂 ವೀಸಾ ಸೇವೆಗಳು\n7. 👨‍💼 ಏಜೆಂಟರನ್ನು ಸಂಪರ್ಕಿಸಿ\n\n1 ರಿಂದ 7 ರವರೆಗೆ ಸಂಖ್ಯೆಯನ್ನು ಕಳುಹಿಸಿ."
  };

  return "✈️ *WELCOME TO A S TOURS & TRAVELS*\nYour Journey, Our Responsibility ❤️\n\n" +
    (menus[lang] || menus.en);
}

async function send(to, body) {
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !id) {
    throw new Error("WhatsApp credentials missing");
  }

  const response = await fetch(
    `https://graph.facebook.com/${API}/${id}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: {
          preview_url: false,
          body
        }
      })
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(JSON.stringify(result));
  }

  return result;
}

async function sendPdf(to, filePath, filename) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !phoneNumberId) {
    throw new Error("WhatsApp credentials missing");
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Ticket PDF not found: ${filePath || "empty path"}`);
  }

  // Cloud API expects the recipient in international digits-only format.
  let recipient = String(to || "").trim().replace(/^00/, "").replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(recipient)) {
    throw new Error("Invalid WhatsApp number. Save it with country code, e.g. 965XXXXXXXX or 91XXXXXXXXXX.");
  }

  const pdfBuffer = fs.readFileSync(filePath);
  if (!pdfBuffer.length) throw new Error("Ticket PDF is empty");

  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([pdfBuffer], { type: "application/pdf" }), filename);

  const upload = await fetch(
    `https://graph.facebook.com/${API}/${phoneNumberId}/media`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }
  );
  const media = await upload.json().catch(() => ({}));
  if (!upload.ok || !media.id) {
    throw new Error(`WhatsApp PDF upload failed (${upload.status}): ${JSON.stringify(media)}`);
  }

  const response = await fetch(
    `https://graph.facebook.com/${API}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "document",
        document: { id: media.id, filename, caption: "Your flight ticket - A S Tours & Travels" }
      })
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.messages?.[0]?.id) {
    throw new Error(`WhatsApp send failed (${response.status}): ${JSON.stringify(result)}`);
  }
  return { ...result, mediaId: media.id, recipient };
}

// -------------------- DATABASE ENQUIRIES --------------------

async function saveEnquiry(phone, data) {
  if (!mongoose.connection.readyState) {
    throw new Error("MongoDB not connected");
  }

  return mongoose.connection
    .collection("whatsappenquiries")
    .insertOne({
      whatsappNumber: phone,
      service: data.service,
      customerName: data.customerName || "",
      customerPhone: data.customerPhone || phone,
      customerEmail: data.customerEmail || "",
      message: data.message || "",
      enquiryStatus: "New",
      source: "WhatsApp",
      createdAt: new Date(),
      updatedAt: new Date()
    });
}

async function saveServiceEnquiry(phone, s) {
  const result = await saveEnquiry(phone, s);

  await send(
    phone,
    "✅ *ENQUIRY RECEIVED*\n\n" +
      `Service: ${s.service}\n` +
      `Name: ${s.customerName}\n` +
      `Mobile: ${s.customerPhone || phone}\n` +
      `Reference: ${result.insertedId}\n\n` +
      "Our team will contact you soon.\n\n" +
      "Thank you for choosing A S Tours & Travels."
  );

  sessions.delete(phone);
}



async function airportCode(value) {
  const original = String(value || "").trim();
  if (!original) return null;

  const key = original
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Common airport names, alternative spellings and IATA codes
  const aliases = {
    "kuwait": "KWI", "kuwait city": "KWI", "kwi": "KWI",
    "dubai": "DXB", "dubai international": "DXB",
    "dubai international airport": "DXB", "dxb": "DXB",

    "hyderabad": "HYD", "hyderabad airport": "HYD", "hyd": "HYD",
    "muscat": "MCT", "muscat international": "MCT",
    "muscat international airport": "MCT", "mct": "MCT",

    "bahrain": "BAH", "manama": "BAH",
    "bahrain international airport": "BAH", "bah": "BAH",

    "riyadh": "RUH", "riyadh airport": "RUH", "ruh": "RUH",
    "jeddah": "JED", "jidda": "JED", "jed": "JED",
    "dammam": "DMM", "dammam airport": "DMM", "dmm": "DMM",

    "kadapa": "CDP", "cuddapah": "CDP", "cdp": "CDP",
    "chennai": "MAA", "madras": "MAA", "maa": "MAA",
    "kochi": "COK", "cochin": "COK", "cok": "COK",
    "calicut": "CCJ", "kozhikode": "CCJ", "ccj": "CCJ",
    "bangalore": "BLR", "bengaluru": "BLR", "blr": "BLR",
    "mumbai": "BOM", "bombay": "BOM", "bom": "BOM",
    "delhi": "DEL", "new delhi": "DEL", "del": "DEL",
    "trivandrum": "TRV", "thiruvananthapuram": "TRV", "trv": "TRV",
    "mangalore": "IXE", "mangaluru": "IXE", "ixe": "IXE",
    "vijayawada": "VGA", "vga": "VGA",
    "visakhapatnam": "VTZ", "vizag": "VTZ", "vtz": "VTZ",
    "tirupati": "TIR", "tir": "TIR",
    "rajahmundry": "RJA", "rja": "RJA",
    "goa": "GOI", "goi": "GOI",
    "abu dhabi": "AUH", "auh": "AUH",
    "sharjah": "SHJ", "shj": "SHJ",
    "doha": "DOH", "doh": "DOH",
    "salalah": "SLL", "sll": "SLL",
    "riyadh king khalid": "RUH",
    "jeddah king abdulaziz": "JED"
  };

  // Telugu city names
  const regionalAliases = {
    "కువైట్": "KWI",
    "కువైట్ సిటీ": "KWI",
    "దుబాయ్": "DXB",
    "హైదరాబాద్": "HYD",
    "మస్కట్": "MCT",
    "బహరిన్": "BAH",
    "బహ్రెయిన్": "BAH",
    "రియాద్": "RUH",
    "జెడ్డా": "JED",
    "దమ్మాం": "DMM",
    "కడప": "CDP",
    "చెన్నై": "MAA",
    "కొచ్చి": "COK",
    "బెంగళూరు": "BLR"
  };

  if (aliases[key]) return aliases[key];
  if (regionalAliases[original]) return regionalAliases[original];

  // Accept any 3-letter IATA code directly
  const upper = original.toUpperCase();
  if (/^[A-Z]{3}$/.test(upper)) return upper;

  // Search Airport Master for other airport/city names
  const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp("^" + escaped + "$", "i");

  const matches = await Airport.find({
    isActive: true,
    $or: [
      { name: regex },
      { city: regex },
      { code: regex }
    ]
  }).select("code name city").limit(10).lean();

  if (!matches.length) return null;

  const codes = [...new Set(matches.map(a => a.code).filter(Boolean))];

  // Do not guess if the name matches multiple airports
  return codes.length === 1 ? codes[0] : null;
}

function travelDateISO(value) {
  const v = String(value || "").trim();

  // Accept DDMMYYYY, for example 01012027
  if (/^\d{8}$/.test(v)) {
    const iso = `${v.slice(4, 8)}-${v.slice(2, 4)}-${v.slice(0, 2)}`;
    return dateOK(iso) ? iso : null;
  }

  // Accept YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return dateOK(v) ? v : null;
  }

  // Accept DD-MM-YYYY
  const m = v.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!m) return null;

  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return dateOK(iso) ? iso : null;
}

function flightPrompt(lang, key) {
  const prompts = {
    te: {
      from: "మీరు ఎక్కడి నుంచి ప్రయాణించాలి? పూర్తి Airport పేరు పంపండి.\nఉదా: Kuwait City, Muscat",
      to: "మీరు ఎక్కడికి వెళ్లాలి? పూర్తి Airport పేరు పంపండి.\nఉదా: Chennai, Hyderabad",
      date: "ప్రయాణ తేదీ పంపండి: DD-MM-YYYY\nఉదా: 15-12-2026",
      invalidAirport: "దయచేసి సరైన Airport పేరు ఎంచుకోండి:\nKuwait City, Dubai, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode, Muscat",
      invalidDate: "తేదీ DD-MM-YYYY రూపంలో పంపండి. ఉదా: 15-12-2026"
    },
    en: {
      from: "Where are you flying from? Enter the full airport/city name.\nExample: Kuwait City",
      to: "Where would you like to go? Enter the full airport/city name.\nExample: Chennai",
      date: "Enter your travel date: DD-MM-YYYY\nExample: 15-12-2026",
      invalidAirport: "Choose a supported airport: Kuwait City, Dubai, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode or Muscat.",
      invalidDate: "Enter the date as DD-MM-YYYY. Example: 15-12-2026"
    },
    hi: {
      from: "आप कहाँ से यात्रा करेंगे? पूरा शहर/एयरपोर्ट नाम लिखें।",
      to: "आप कहाँ जाना चाहते हैं? पूरा शहर/एयरपोर्ट नाम लिखें।",
      date: "यात्रा की तारीख DD-MM-YYYY में भेजें।",
      invalidAirport: "कृपया Kuwait City, Dubai, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode या Muscat चुनें।",
      invalidDate: "तारीख DD-MM-YYYY में भेजें।"
    },
    ta: {
      from: "எங்கிருந்து பயணம் செய்ய விரும்புகிறீர்கள்? விமான நிலையத்தின் முழுப் பெயரை அனுப்பவும்.",
      to: "எங்கு செல்ல விரும்புகிறீர்கள்? முழு நகரப் பெயரை அனுப்பவும்.",
      date: "பயணத் தேதியை DD-MM-YYYY வடிவில் அனுப்பவும்.",
      invalidAirport: "Kuwait City, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode அல்லது Muscat தேர்வு செய்யவும்.",
      invalidDate: "தேதியை DD-MM-YYYY வடிவில் அனுப்பவும்."
    },
    ml: {
      from: "എവിടെ നിന്നാണ് യാത്ര തുടങ്ങുന്നത്? പൂർണ്ണ വിമാനത്താവള/നഗരത്തിന്റെ പേര് അയയ്ക്കുക.",
      to: "എവിടേക്കാണ് പോകേണ്ടത്? പൂർണ്ണ നഗരത്തിന്റെ പേര് അയയ്ക്കുക.",
      date: "യാത്രാ തീയതി DD-MM-YYYY രൂപത്തിൽ അയയ്ക്കുക.",
      invalidAirport: "Kuwait City, Dubai, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode അല്ലെങ്കിൽ Muscat തിരഞ്ഞെടുക്കുക.",
      invalidDate: "തീയതി DD-MM-YYYY രൂപത്തിൽ അയയ്ക്കുക."
    },
    kn: {
      from: "ನೀವು ಎಲ್ಲಿಂದ ಪ್ರಯಾಣಿಸುತ್ತೀರಿ? ಪೂರ್ಣ ವಿಮಾನ ನಿಲ್ದಾಣ/ನಗರದ ಹೆಸರನ್ನು ಕಳುಹಿಸಿ.",
      to: "ನೀವು ಎಲ್ಲಿಗೆ ಹೋಗಲು ಬಯಸುತ್ತೀರಿ? ಪೂರ್ಣ ನಗರದ ಹೆಸರನ್ನು ಕಳುಹಿಸಿ.",
      date: "ಪ್ರಯಾಣದ ದಿನಾಂಕವನ್ನು DD-MM-YYYY ರೂಪದಲ್ಲಿ ಕಳುಹಿಸಿ.",
      invalidAirport: "Kuwait City, Chennai, Hyderabad, Bengaluru, Kochi, Kozhikode ಅಥವಾ Muscat ಆಯ್ಕೆಮಾಡಿ.",
      invalidDate: "ದಿನಾಂಕವನ್ನು DD-MM-YYYY ರೂಪದಲ್ಲಿ ಕಳುಹಿಸಿ."
    }
  };
  return (prompts[lang] || prompts.en)[key];
}


function flightText(lang, key) {
  const messages = {
    en: {
      heading: "✈️ *AVAILABLE FLIGHT OFFERS*",
      choose: "Please select a flight option number.",
      invalid: "Please enter a valid flight option number.",
      book: "To continue booking, reply *BOOK NOW*.",
      bookPrompt: "To start booking, please reply *BOOK NOW*.",
      adults: "Number of adults? Minimum 1.",
      children: "Number of children? (0 allowed)",
      infants: "Number of infants? (0 allowed)",
      number: "Please enter a number.",
      count: "Please enter a valid passenger count. Maximum 9."
    },
    te: {
      heading: "✈️ *అందుబాటులో ఉన్న ఫ్లైట్ ఆఫర్లు*",
      choose: "దయచేసి ఫ్లైట్ ఆప్షన్ నంబర్ ఎంచుకోండి.",
      invalid: "దయచేసి సరైన ఫ్లైట్ ఆప్షన్ నంబర్ పంపండి.",
      book: "బుకింగ్ కొనసాగించడానికి *BOOK NOW* అని పంపండి.",
      bookPrompt: "బుకింగ్ ప్రారంభించడానికి *BOOK NOW* అని పంపండి.",
      adults: "ఎంతమంది పెద్దలు? కనీసం 1.",
      children: "పిల్లల సంఖ్య? (0 పంపవచ్చు)",
      infants: "చిన్న పిల్లల సంఖ్య? (0 పంపవచ్చు)",
      number: "దయచేసి నంబర్ పంపండి.",
      count: "సరైన ప్రయాణికుల సంఖ్య పంపండి. గరిష్టంగా 9."
    },
    hi: {
      heading: "✈️ *उपलब्ध फ्लाइट ऑफर*",
      choose: "कृपया फ्लाइट विकल्प नंबर चुनें।",
      invalid: "कृपया सही फ्लाइट विकल्प नंबर भेजें।",
      book: "बुकिंग जारी रखने के लिए *BOOK NOW* भेजें।",
      bookPrompt: "बुकिंग शुरू करने के लिए *BOOK NOW* भेजें।",
      adults: "कितने वयस्क? कम से कम 1।",
      children: "बच्चों की संख्या? (0 भी भेज सकते हैं)",
      infants: "शिशुओं की संख्या? (0 भी भेज सकते हैं)",
      number: "कृपया नंबर भेजें।",
      count: "सही यात्रियों की संख्या भेजें। अधिकतम 9।"
    },
    ta: {
      heading: "✈️ *கிடைக்கும் விமான சலுகைகள்*",
      choose: "விமான விருப்ப எண்ணைத் தேர்ந்தெடுக்கவும்.",
      invalid: "சரியான விமான விருப்ப எண்ணை அனுப்பவும்.",
      book: "தொடர *BOOK NOW* என்று அனுப்பவும்.",
      bookPrompt: "முன்பதிவைத் தொடங்க *BOOK NOW* என்று அனுப்பவும்.",
      adults: "பெரியவர்கள் எத்தனை பேர்? குறைந்தது 1.",
      children: "குழந்தைகள் எண்ணிக்கை? (0 அனுமதி)",
      infants: "சிசுக்கள் எண்ணிக்கை? (0 அனுமதி)",
      number: "எண்ணை அனுப்பவும்.",
      count: "சரியான பயணிகள் எண்ணிக்கையை அனுப்பவும். அதிகபட்சம் 9."
    },
    ml: {
      heading: "✈️ *ലഭ്യമായ ഫ്ലൈറ്റ് ഓഫറുകൾ*",
      choose: "ഫ്ലൈറ്റ് ഓപ്ഷൻ നമ്പർ തിരഞ്ഞെടുക്കുക.",
      invalid: "ശരിയായ ഫ്ലൈറ്റ് ഓപ്ഷൻ നമ്പർ അയയ്ക്കുക.",
      book: "തുടരാൻ *BOOK NOW* എന്ന് അയയ്ക്കുക.",
      bookPrompt: "ബുക്കിംഗ് ആരംഭിക്കാൻ *BOOK NOW* എന്ന് അയയ്ക്കുക.",
      adults: "മുതിർന്നവർ എത്ര പേർ? കുറഞ്ഞത് 1.",
      children: "കുട്ടികളുടെ എണ്ണം? (0 അനുവദനീയമാണ്)",
      infants: "ശിശുക്കളുടെ എണ്ണം? (0 അനുവദനീയമാണ്)",
      number: "ഒരു നമ്പർ അയയ്ക്കുക.",
      count: "ശരിയായ യാത്രക്കാരുടെ എണ്ണം അയയ്ക്കുക. പരമാവധി 9."
    },
    kn: {
      heading: "✈️ *ಲಭ್ಯವಿರುವ ವಿಮಾನ ಆಫರ್‌ಗಳು*",
      choose: "ವಿಮಾನ ಆಯ್ಕೆಯ ಸಂಖ್ಯೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ.",
      invalid: "ಸರಿಯಾದ ವಿಮಾನ ಆಯ್ಕೆಯ ಸಂಖ್ಯೆಯನ್ನು ಕಳುಹಿಸಿ.",
      book: "ಮುಂದುವರಿಸಲು *BOOK NOW* ಎಂದು ಕಳುಹಿಸಿ.",
      bookPrompt: "ಬುಕಿಂಗ್ ಪ್ರಾರಂಭಿಸಲು *BOOK NOW* ಎಂದು ಕಳುಹಿಸಿ.",
      adults: "ವಯಸ್ಕರು ಎಷ್ಟು ಜನ? ಕನಿಷ್ಠ 1.",
      children: "ಮಕ್ಕಳ ಸಂಖ್ಯೆ? (0 ಅನುಮತಿ)",
      infants: "ಶಿಶುಗಳ ಸಂಖ್ಯೆ? (0 ಅನುಮತಿ)",
      number: "ದಯವಿಟ್ಟು ಸಂಖ್ಯೆಯನ್ನು ಕಳುಹಿಸಿ.",
      count: "ಸರಿಯಾದ ಪ್ರಯಾಣಿಕರ ಸಂಖ್ಯೆಯನ್ನು ಕಳುಹಿಸಿ. ಗರಿಷ್ಠ 9."
    }
  };
  return (messages[lang] || messages.en)[key];
}

// -------------------- FLIGHT OFFERS --------------------

async function searchOffers(from, to, date) {
  return searchFlightOffers(from, to, date);
}
function offerLine(offer, index, lang = "en") {
  const labels = {
    en: ["Flight", "Route", "Date", "Departure", "Arrival", "Type", "Baggage", "Adult", "Child", "Infant", "Available Seats"],
    te: ["ఫ్లైట్", "మార్గం", "తేదీ", "బయలుదేరు", "చేరుకునే సమయం", "రకం", "బ్యాగేజ్", "పెద్దలు", "పిల్లలు", "చిన్న పిల్లలు", "సీట్లు"],
    hi: ["फ्लाइट", "रूट", "तारीख", "प्रस्थान", "आगमन", "प्रकार", "बैगेज", "वयस्क", "बच्चे", "शिशु", "उपलब्ध सीटें"],
    ta: ["விமானம்", "வழித்தடம்", "தேதி", "புறப்படும் நேரம்", "வருகை", "வகை", "பேக்கேஜ்", "பெரியவர்கள்", "குழந்தைகள்", "சிசுக்கள்", "இருக்கைகள்"],
    ml: ["ഫ്ലൈറ്റ്", "റൂട്ട്", "തീയതി", "പുറപ്പെടൽ", "എത്തിച്ചേരൽ", "തരം", "ബാഗേജ്", "മുതിർന്നവർ", "കുട്ടികൾ", "ശിശുക്കൾ", "സീറ്റുകൾ"],
    kn: ["ವಿಮಾನ", "ಮಾರ್ಗ", "ದಿನಾಂಕ", "ನಿರ್ಗಮನ", "ಆಗಮನ", "ವಿಧ", "ಬ್ಯಾಗೇಜ್", "ವಯಸ್ಕರು", "ಮಕ್ಕಳು", "ಶಿಶುಗಳು", "ಲಭ್ಯವಿರುವ ಸೀಟುಗಳು"]
  };
  const L = labels[lang] || labels.en;
  const fare = v => v == null ? "N/A" : `₹${v}`;
  const date = String(offer.departureDate || "").slice(0, 10);

  return (
    `\n*${index + 1}. ${offer.airline}*\n` +
    `${L[0]}: ${offer.flightNumber}\n` +
    `${L[1]}: ${offer.fromAirport.code} → ${offer.toAirport.code}\n` +
    `${L[2]}: ${date}\n` +
    `${L[3]}: ${offer.departureTime}\n` +
    `${L[4]}: ${offer.arrivalTime}\n` +
    `${L[5]}: ${offer.flightType}\n` +
    `${L[6]}: ${offer.checkInBaggage} + ${offer.cabinBaggage}\n` +
    `${L[7]}: ${fare(offer.adultFare)}\n` +
    `${L[8]}: ${fare(offer.childFare)}\n` +
    `${L[9]}: ${fare(offer.infantFare)}\n` +
    `${L[10]}: ${offer.availableSeats}\n`
  );
}
// -------------------- CREATE FLIGHT BOOKING --------------------

async function createBooking(phone, s) {
  const seats = s.counts.adults + s.counts.children;

  const offer = await FlightOffer.findOneAndUpdate(
    {
      _id: s.offerId,
      offerStatus: "Active",
      availableSeats: { $gte: seats }
    },
    {
      $inc: {
        availableSeats: -seats
      }
    },
    {
      new: true
    }
  );

  if (!offer) {
    throw new Error("Offer inactive or seats unavailable");
  }

  const total =
    s.counts.adults * offer.adultFare +
    s.counts.children * offer.childFare +
    s.counts.infants * offer.infantFare;

  try {
    return await Booking.create({
      bookingSource: "WhatsApp",
      customerWhatsApp: phone,
      customerPhone: s.customerPhone,
      customerEmail: s.email,

      flightOfferId: offer._id,

      flight: {
        offerId: String(offer._id),
        airline: offer.airline,
        airlineCode: offer.airlineCode,
        flightNumber: offer.flightNumber,
        fromAirport: offer.fromAirport,
        toAirport: offer.toAirport,
        departureDate: offer.departureDate,
        departureTime: offer.departureTime,
        arrivalTime: offer.arrivalTime,
        arrivalDate: offer.arrivalDate,
        travelClass: offer.travelClass,
        flightType: offer.flightType,
        transitAirports: offer.transitAirports,
        checkInBaggage: offer.checkInBaggage,
        cabinBaggage: offer.cabinBaggage
      },

      passengers: s.passengers.map(p => ({
        ...p,
        dob: new Date(p.dob),
        passportIssueDate: new Date(p.passportIssueDate),
        passportExpiryDate: new Date(p.passportExpiryDate)
      })),

      adults: s.counts.adults,
      children: s.counts.children,
      infants: s.counts.infants,

      adultFare: offer.adultFare,
      childFare: offer.childFare,
      infantFare: offer.infantFare,

      totalFare: total,
      currency: "INR",

      bookingStatus: "Pending",
      paymentStatus: "Pending",
      pendingExpiresAt: new Date(Date.now() + 30 * 60 * 1000)
    });
  } catch (error) {
    await FlightOffer.updateOne(
      { _id: offer._id },
      {
        $inc: {
          availableSeats: seats
        }
      }
    );

    throw error;
  }
}

// -------------------- START SERVICE ENQUIRY --------------------

async function startService(phone, service) {
  put(phone, {
    step: "serviceName",
    service
  });

  await send(
    phone,
    `*${service.toUpperCase()} ENQUIRY*\n\n` +
      "Mee full name pampandi."
  );
}

// -------------------- TEXT PROCESSING --------------------

function isLanguageCommand(value) {
  const command = String(value || "").trim().toLowerCase();
  return [
    "language", "change language", "change-language",
    "భాష", "భాష మార్చు", "भाषा", "भाषा बदलें",
    "மொழி", "மொழியை மாற்று", "ഭാഷ", "ഭാഷ മാറ്റുക",
    "ಭಾಷೆ", "ಭಾಷೆ ಬದಲಿಸಿ"
  ].includes(command);
}

async function processText(phone, raw) {
  const t = raw.trim();
  const low = t.toLowerCase();
  console.log("CUSTOMER MESSAGE RECEIVED:", JSON.stringify(t));

  let s = get(phone);

  // Persistent customer language preference
  let preference = await WhatsAppPreference.findOne({
    whatsappNumber: phone
  });

  if (isLanguageCommand(t)) {
    put(phone, { step: "language" });
    await send(phone, languagePrompt());
    return;
  }

  if (s?.step === "language") {
    const languageMap = {
      "1": "te", "telugu": "te", "te": "te",
      "2": "en", "english": "en", "en": "en",
      "3": "hi", "hindi": "hi", "hi": "hi",
      "4": "ta", "tamil": "ta", "ta": "ta",
      "5": "ml", "malayalam": "ml", "ml": "ml",
      "6": "kn", "kannada": "kn", "kn": "kn"
    };

    const selectedLanguage = languageMap[low];

    if (!selectedLanguage) {
      put(phone, { step: "language" });
      await send(phone, languagePrompt());
      return;
    }

    preference = await WhatsAppPreference.findOneAndUpdate(
      { whatsappNumber: phone },
      { $set: { language: selectedLanguage } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    sessions.delete(phone);
    await send(phone, "✅ Language saved successfully.\n\n" + menu(preference.language));
    return;
  }

  const lang = preference?.language || "en";

  // Main menu commands

  if (["hi", "hello", "start", "menu"].includes(low)) {
    sessions.delete(phone);
    await send(phone, menu(lang));
    return;
  }

  if (low === "cancel") {
    sessions.delete(phone);
    await send(phone, "Your current process has been cancelled.\n\n" + menu(lang));
    return;
  }

  if (["back", "main menu"].includes(low)) {
    sessions.delete(phone);
    await send(phone, menu(lang));
    return;
  }

  // Main menu options

  if (!s) {
    if (low === "1" || low === "language" || low === "language selection") {
      put(phone, { step: "language" });
      await send(phone, languagePrompt());
      return;
    }

    if (["2", "flight", "flights", "flight booking"].includes(low)) {
      put(phone, { step: "from" });
      await send(phone, "✈️ *FLIGHT SEARCH*\n\n" + flightPrompt(lang, "from"));
      return;
    }

    if (["3", "hotel", "hotels"].includes(low)) {
      await startService(phone, "Hotels");
      return;
    }

    if (["4", "holiday", "holiday packages"].includes(low)) {
      await startService(phone, "Holiday Packages");
      return;
    }

    if (["5", "umrah", "umrah packages"].includes(low)) {
      await startService(phone, "Umrah Packages");
      return;
    }

    if (["6", "visa", "visa services"].includes(low)) {
      await startService(phone, "Visa Services");
      return;
    }

    if (["7", "agent", "talk to agent", "contact to agent", "support", "help"].includes(low)) {
      await startService(phone, "Talk to Agent");
      return;
    }

    if (["my bookings", "bookings"].includes(low)) {
      const bookings = await Booking.find({
        customerWhatsApp: phone
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();

      await send(
        phone,
        bookings.length
          ? bookings
              .map(
                b =>
                  `${b.bookingReference} | ${b.bookingStatus} | ${b.paymentStatus} | ₹${b.totalFare}`
              )
              .join("\n")
          : "Mee bookings levu."
      );

      return;
    }

    if (["status", "booking status"].includes(low)) {
      put(phone, { step: "status" });
      await send(phone, "Mee Booking Reference pampandi.");
      return;
    }

    await send(phone, menu(lang));
    return;
  }

  // Service enquiry steps

  if (s.step === "serviceName") {
    if (t.length < 2 || t.length > 80) {
      await send(phone, "Valid full name pampandi.");
      return;
    }

    put(phone, {
      ...s,
      customerName: t,
      step: "servicePhone"
    });

    await send(
      phone,
      "Contact mobile number country code tho pampandi.\nExample: 919876543210"
    );
    return;
  }

  if (s.step === "servicePhone") {
    const number = t.replace(/[+\s()-]/g, "");

    if (!/^\d{8,15}$/.test(number)) {
      await send(phone, "Valid mobile number with country code pampandi.");
      return;
    }

    put(phone, {
      ...s,
      customerPhone: number,
      step: "serviceEmail"
    });

    await send(phone, "Email address pampandi. Email lekapothe SKIP ani reply cheyyandi.");
    return;
  }

  if (s.step === "serviceEmail") {
    if (low !== "skip" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) {
      await send(phone, "Valid email pampandi or SKIP ani reply cheyyandi.");
      return;
    }

    put(phone, {
      ...s,
      customerEmail: low === "skip" ? "" : t.toLowerCase(),
      step: "serviceMessage"
    });

    await send(
      phone,
      "Mee requirement details pampandi.\n\n" +
        "Example: Travel date, destination, number of persons, budget etc."
    );
    return;
  }

  if (s.step === "serviceMessage") {
    if (t.length < 3 || t.length > 1500) {
      await send(phone, "Mee requirement konchem detail ga pampandi.");
      return;
    }

    put(phone, {
      ...s,
      message: t,
      step: "serviceConfirm"
    });

    await send(
      phone,
      "*ENQUIRY SUMMARY*\n\n" +
        `Service: ${s.service}\n` +
        `Name: ${s.customerName}\n` +
        `Mobile: ${s.customerPhone || phone}\n` +
        `Email: ${s.customerEmail || "Not provided"}\n` +
        `Requirement: ${t}\n\n` +
        "Save cheyyadaniki *CONFIRM* ani reply cheyyandi.\n" +
        "Cancel cheyyadaniki *CANCEL*."
    );
    return;
  }

  if (s.step === "serviceConfirm") {
    if (low !== "confirm") {
      await send(phone, "Enquiry save cheyyadaniki CONFIRM ani reply cheyyandi.");
      return;
    }

    await saveServiceEnquiry(phone, s);
    return;
  }

  // Flight search

  if (s.step === "from") {
    const code = await airportCode(t);
    if (!code) {
      await send(phone, flightPrompt(lang, "invalidAirport"));
      return;
    }

    put(phone, { ...s, step: "to", from: code });
    await send(phone, flightPrompt(lang, "to"));
    return;
  }

  if (s.step === "to") {
    const code = await airportCode(t);
    if (!code || code === s.from) {
      await send(phone, flightPrompt(lang, "invalidAirport"));
      return;
    }

    put(phone, { ...s, step: "date", to: code });
    await send(phone, flightPrompt(lang, "date"));
    return;
  }

  if (s.step === "date") {
    const dateISO = travelDateISO(t);
    if (!dateISO) {
      await send(phone, flightPrompt(lang, "invalidDate"));
      return;
    }

    const offers = await searchOffers(s.from, s.to, dateISO);

    if (!offers.length) {
      sessions.delete(phone);
      const noOffersMessages = {
        te: "క్షమించండి. ఈ మార్గంలో మీరు ఎంచుకున్న తేదీకి ప్రస్తుతం ఫ్లైట్ ఆఫర్లు అందుబాటులో లేవు.",
        en: "Sorry, no active flight offers are available for this route and date.",
        hi: "क्षमा करें, इस रूट और तारीख के लिए अभी कोई सक्रिय फ्लाइट ऑफर उपलब्ध नहीं है。",
        ta: "மன்னிக்கவும், இந்த வழித்தடம் மற்றும் தேதிக்கு தற்போது விமான சலுகைகள் இல்லை.",
        ml: "ക്ഷമിക്കണം, ഈ റൂട്ടിലും തീയതിയിലും നിലവിൽ ഫ്ലൈറ്റ് ഓഫറുകൾ ലഭ്യമല്ല.",
        kn: "ಕ್ಷಮಿಸಿ, ಈ ಮಾರ್ಗ ಮತ್ತು ದಿನಾಂಕಕ್ಕೆ ಪ್ರಸ್ತುತ ಯಾವುದೇ ವಿಮಾನ ಆಫರ್‌ಗಳು ಲಭ್ಯವಿಲ್ಲ."
      };
      await send(phone, noOffersMessages[lang] || noOffersMessages.en);
      return;
    }

    put(phone, {
      ...s,
      step: "choose",
      offers
    });

    await send(
      phone,
      flightText(lang, "heading") + "\n" +
        offers.map((offer, index) => offerLine(offer, index, lang)).join("\n") +
        "\n" + flightText(lang, "choose")
    );

    return;
  }

  if (s.step === "choose") {
    const n = Number(t);

    if (!Number.isInteger(n) || n < 1 || n > s.offers.length) {
      await send(phone, flightText(lang, "invalid"));
      return;
    }

    const offer = s.offers[n - 1];

    put(phone, {
      ...s,
      step: "bookNow",
      offerId: String(offer._id),
      chosen: offer
    });

    await send(
      phone,
      offerLine(offer, 0, lang) +
        "\n" + flightText(lang, "book")
    );

    return;
  }

  if (s.step === "bookNow") {
    if (low !== "book now") {
      await send(phone, flightText(lang, "bookPrompt"));
      return;
    }

    put(phone, {
      ...s,
      step: "adults",
      counts: {}
    });

    await send(phone, flightText(lang, "adults"));
    return;
  }

  // Passenger counts

  if (["adults", "children", "infants"].includes(s.step)) {
    if (!/^\d+$/.test(t)) {
      await send(phone, flightText(lang, "number"));
      return;
    }

    const n = Number(t);

    if (n > 9 || n < (s.step === "adults" ? 1 : 0)) {
      await send(phone, flightText(lang, "count"));
      return;
    }

    const counts = {
      ...s.counts,
      [s.step]: n
    };

    if (s.step === "adults") {
      put(phone, {
        ...s,
        step: "children",
        counts
      });

      await send(phone, flightText(lang, "children"));
      return;
    }

    if (s.step === "children") {
      put(phone, {
        ...s,
        step: "infants",
        counts
      });

      await send(phone, flightText(lang, "infants"));
      return;
    }

    counts.infants = n;

    const total =
      counts.adults +
      counts.children +
      counts.infants;

    const seatCount = counts.adults + counts.children;

    if (
      total > 9 ||
      seatCount > s.chosen.availableSeats ||
      counts.infants > counts.adults
    ) {
      put(phone, {
        ...s,
        step: "adults",
        counts: {}
      });

      await send(
        phone,
        "Passenger count/seats invalid. Infants cannot exceed adults. Adults count malli pampandi."
      );

      return;
    }

    const types = [
      ...Array(counts.adults).fill("Adult"),
      ...Array(counts.children).fill("Child"),
      ...Array(counts.infants).fill("Infant")
    ];

    put(phone, {
      ...s,
      step: "passengers",
      counts,
      types,
      passengers: [],
      pi: 0,
      fi: 0
    });

    await send(
      phone,
      `Passenger 1/${total} (${types[0]}) - ${FIELDS[0][1]} pampandi.`
    );

    return;
  }

  // Passenger details

  if (s.step === "passengers") {
    const [key, label] = FIELDS[s.fi];
    if (key === "title") {
      const title = t.trim().toUpperCase();
      if (!["MR", "MRS", "MS", "MASTER", "MISS"].includes(title)) {
        await send(phone, "MR, MRS, MS, MASTER, MISS lo okati pampandi.");
        return;
      }
    }

    if (key === "gender") {
      const gender = t.trim().toLowerCase();
      if (!["male", "female"].includes(gender)) {
        await send(phone, "Gender Male or Female ani pampandi.");
        return;
      }
    }

    if (["dob", "passportIssueDate", "passportExpiryDate"].includes(key)) {
      const normalized = normalizeDate(t);
      if (!normalized) {
        await send(phone, "Enter date as DD-MM-YYYY or YYYY-MM-DD.");
        return;
      }
    }

    if (
      key === "passportNumber" &&
      !/^[A-Za-z0-9]{5,20}$/.test(t)
    ) {
      await send(phone, "Valid passport number pampandi.");
      return;
    }

    if (
      ["firstName", "lastName"].includes(key) &&
      (t.length < 2 || t.length > 60)
    ) {
      await send(phone, "Valid name pampandi.");
      return;
    }

    const passengers = [...s.passengers];

    const passenger = {
      ...(passengers[s.pi] || {}),
      passengerType: s.types[s.pi]
    };

    passenger[key] =
      ["dob", "passportIssueDate", "passportExpiryDate"].includes(key)
        ? normalizeDate(t)
        : key === "passportNumber" || key === "title"
          ? t.trim().toUpperCase()
          : key === "gender"
            ? (t.trim().toLowerCase() === "male" ? "Male" : "Female")
            : t.trim();
    if (key === "passportExpiryDate") {
      const issue = new Date(passenger.passportIssueDate);
      const expiry = new Date(passenger.passportExpiryDate);

      if (
        expiry <= issue ||
        expiry <= new Date()
      ) {
        await send(
          phone,
          "Passport expiry date issue date taruvata undali, future date ayi undali. Mallee pampandi."
        );
        return;
      }
    }

    passengers[s.pi] = passenger;

    let fi = s.fi + 1;
    let pi = s.pi;

    if (fi >= FIELDS.length) {
      fi = 0;
      pi++;
    }

    if (pi >= s.types.length) {
      put(phone, {
        ...s,
        passengers,
        step: "passportDocs",
        docIndex: 0
      });

      await send(
        phone,
        "Passenger 1 passport image/PDF WhatsApp lo upload cheyyandi."
      );

      return;
    }

    put(phone, {
      ...s,
      passengers,
      fi,
      pi
    });

    await send(
      phone,
      `Passenger ${pi + 1}/${s.types.length} (${s.types[pi]}) - ${FIELDS[fi][1]} pampandi.`
    );

    return;
  }

  // Customer contact details

  if (s.step === "customerPhone") {
    const number = t.replace(/[+\s()-]/g, "");

    if (!/^\d{8,15}$/.test(number)) {
      await send(phone, "Country code tho valid mobile number pampandi.");
      return;
    }

    put(phone, {
      ...s,
      customerPhone: number,
      step: "email"
    });

    await send(phone, "Customer email address pampandi.");
    return;
  }

  if (s.step === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) {
      await send(phone, "Valid email address pampandi.");
      return;
    }

    put(phone, {
      ...s,
      email: t.toLowerCase(),
      step: "review"
    });

    const counts = s.counts;
    const offer = s.chosen;

    const total =
      counts.adults * offer.adultFare +
      counts.children * offer.childFare +
      counts.infants * offer.infantFare;

    await send(
      phone,
      "*FLIGHT BOOKING SUMMARY*\n\n" +
        `Flight: ${offer.airline} ${offer.flightNumber}\n` +
        `Route: ${offer.fromAirport.code} - ${offer.toAirport.code}\n` +
        `Adults: ${counts.adults} x ₹${offer.adultFare}\n` +
        `Children: ${counts.children} x ₹${offer.childFare}\n` +
        `Infants: ${counts.infants} x ₹${offer.infantFare}\n\n` +
        `Total: ₹${total}\n` +
        `Email: ${t}\n\n` +
        "Booking save cheyyadaniki *CONFIRM* ani reply cheyyandi."
    );

    return;
  }

  if (s.step === "review") {
    if (low !== "confirm") {
      await send(phone, "Booking save cheyyadaniki CONFIRM ani reply cheyyandi.");
      return;
    }

    const booking = await createBooking(phone, s);

    sessions.delete(phone);

    await send(
      phone,
      "✅ *BOOKING REQUEST CREATED*\n\n" +
        `Reference: ${booking.bookingReference}\n` +
        `Total: ₹${booking.totalFare}\n` +
        "Booking Status: Confirmed\n" +
        "Payment Status: Pending\n\n" +
        "Our team will contact you for the next steps.\n\n" +
        "Thank you for choosing A S Tours & Travels."
    );

    return;
  }

  // Booking status

  if (s.step === "status") {
    const booking = await Booking.findOne({
      bookingReference: t.toUpperCase(),
      customerWhatsApp: phone
    }).lean();

    sessions.delete(phone);

    await send(
      phone,
      booking
        ? `${booking.bookingReference}\nBooking: ${booking.bookingStatus}\nPayment: ${booking.paymentStatus}`
        : "Booking not found."
    );

    return;
  }

  await send(phone, menu(lang));
}

// -------------------- INCOMING WHATSAPP MESSAGES --------------------

async function handleIncoming(msg) {
  const phone = msg.from;
  const s = get(phone);

  if (msg.type === "text" && isLanguageCommand(msg.text?.body)) {
    await processText(phone, msg.text?.body || "");
    return;
  }

  if (s?.step === "passportDocs") {
    if (!["image", "document"].includes(msg.type)) {
      await send(phone, "Passport image or PDF document pampandi.");
      return;
    }

    const media = msg.image || msg.document;
    const mime = media?.mime_type || "";

    if (
      !(mime.startsWith("image/") || mime === "application/pdf")
    ) {
      await send(phone, "Image/PDF matrame accept chestham.");
      return;
    }

    const ext =
      mime === "application/pdf"
        ? "pdf"
        : mime === "image/png"
          ? "png"
          : "jpg";

    const index = s.docIndex || 0;

    const destination = path.join(
      PASS_DIR,
      `${phone}_${Date.now()}_${index}.${ext}`
    );

    await downloadMedia(media.id, destination);

    const passengers = [...s.passengers];

    passengers[index].passportDocumentPath = destination;

    const next = index + 1;

    if (next < passengers.length) {
      put(phone, {
        ...s,
        passengers,
        docIndex: next
      });

      await send(
        phone,
        `Passenger ${next + 1} passport document pampandi.`
      );

      return;
    }

    put(phone, {
      ...s,
      passengers,
      step: "customerPhone"
    });

    await send(
      phone,
      "Customer contact mobile number country code tho pampandi.\nExample: 919876543210"
    );

    return;
  }

  if (msg.type === "text") {
    await processText(phone, msg.text?.body || "");
    return;
  }

  await send(
    phone,
    "Please follow the current step. Passport upload stage lo image/PDF pampandi."
  );
}

// -------------------- DOWNLOAD WHATSAPP MEDIA --------------------

async function downloadMedia(mediaId, destination) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;

  if (!token) {
    throw new Error("WhatsApp access token missing");
  }

  const response = await fetch(
    `https://graph.facebook.com/${API}/${mediaId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );

  const info = await response.json();

  if (!response.ok || !info.url) {
    throw new Error("WhatsApp media URL unavailable");
  }

  const fileResponse = await fetch(info.url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!fileResponse.ok) {
    throw new Error("Passport download failed");
  }

  const buffer = Buffer.from(
    await fileResponse.arrayBuffer()
  );

  if (buffer.length > 8 * 1024 * 1024) {
    throw new Error("Passport file exceeds 8 MB");
  }

  fs.mkdirSync(path.dirname(destination), {
    recursive: true
  });

  fs.writeFileSync(destination, buffer);
}

// -------------------- WEBHOOK VERIFY --------------------

router.get("/webhook", (req, res) => {
  if (
    req.query["hub.mode"] === "subscribe" &&
    req.query["hub.verify_token"] === process.env.WHATSAPP_VERIFY_TOKEN
  ) {
    return res
      .status(200)
      .send(req.query["hub.challenge"]);
  }

  return res.sendStatus(403);
});

// -------------------- WEBHOOK RECEIVE --------------------


// -------------------- WEBHOOK RECEIVE --------------------

router.post("/webhook", (req, res) => {
  // Respond to Meta immediately
  res.sendStatus(200);

  try {
    const body = req.body;

    console.log("\n========== WHATSAPP WEBHOOK RECEIVED ==========");

    if (body?.object !== "whatsapp_business_account") {
      console.log("Invalid webhook object:", body?.object);
      return;
    }

    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== "messages") {
          console.log("Ignored webhook field:", change.field);
          continue;
        }

        const value = change.value || {};

        const incomingId = String(
          value.metadata?.phone_number_id || ""
        );

        const configuredId = String(
          process.env.WHATSAPP_PHONE_NUMBER_ID || ""
        );

        const maskId = id => id ? `...${id.slice(-4)}` : "(empty)";

        console.log("Incoming Phone Number ID:", maskId(incomingId));
        console.log("Configured Phone Number ID:", maskId(configuredId));

        if (!incomingId || incomingId !== configuredId) {
          console.log("ERROR: Phone Number ID mismatch");
          continue;
        }

        const messages = value.messages || [];

        console.log("Incoming messages count:", messages.length);

        if (messages.length === 0) {
          console.log("No incoming messages in this webhook event.");
        }

        for (const msg of messages) {
          if (msg.id && seen.has(msg.id)) {
            console.log("Duplicate message ignored.");
            continue;
          }

          if (msg.id) {
            seen.set(msg.id, Date.now());
          }

          console.log("Incoming message type:", msg.type);
          console.log(
            "Sender last 4 digits:",
            String(msg.from || "").slice(-4)
          );

          handleIncoming(msg)
            .then(() => {
              console.log("WhatsApp message processed successfully.");
            })
            .catch(error => {
              console.error(
                "WHATSAPP MESSAGE PROCESSING ERROR:",
                error.message || error
              );
            });
        }
      }
    }

    // Remove old duplicate message IDs
    for (const [id, at] of seen) {
      if (Date.now() - at > 3600000) {
        seen.delete(id);
      }
    }

    console.log("========== WEBHOOK PROCESSING FINISHED ==========\n");

  } catch (error) {
    console.error(
      "WHATSAPP WEBHOOK ERROR:",
      error.message || error
    );
  }
});


// -------------------- PAYMENT CONFIRMATION --------------------

async function confirmPaidAndSendTicket(
  bookingId,
  verifiedTransactionId
) {
  if (!mongoose.isValidObjectId(bookingId)) {
    throw new Error("Invalid booking ID");
  }

  const booking = await Booking.findById(bookingId);

  if (!booking) {
    throw new Error("Booking not found");
  }

  booking.paymentStatus = "Paid";
  booking.bookingStatus = "Confirmed";
  booking.paymentProvider = "PhonePe";
  booking.paymentTransactionId = verifiedTransactionId;
  booking.paymentVerifiedAt = new Date();

  const pdf = await generateTicketPdf(booking);

  booking.ticketPdfPath = pdf;
  booking.ticketPdfGeneratedAt = new Date();

  await booking.save();

  if (booking.customerWhatsApp) {
    await sendPdf(
      booking.customerWhatsApp,
      pdf,
      `${booking.bookingReference}.pdf`
    );

    booking.ticketSentOnWhatsApp = true;

    await booking.save();
  }

  return booking;
}

router.confirmPaidAndSendTicket = confirmPaidAndSendTicket;
router.sendPdf = sendPdf;

module.exports = router;