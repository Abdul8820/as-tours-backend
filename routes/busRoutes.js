const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const REQUESTS_FILE = path.join(DATA_DIR, 'busRequests.json');

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(REQUESTS_FILE)) fs.writeFileSync(REQUESTS_FILE, JSON.stringify([], null, 2), 'utf8');
}

function readRequests() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(REQUESTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRequests(list) {
  ensureStorage();
  fs.writeFileSync(REQUESTS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

router.post('/request', (req, res) => {
  const {
    fromCity,
    toCity,
    journeyDate,
    busType,
    seatsCount,
    operatorPreference,
    passengers,
    customerName,
    customerPhone,
    customerEmail,
    notes,
  } = req.body || {};

  if (!fromCity || !toCity || !journeyDate || !customerPhone) {
    return res.status(400).json({
      success: false,
      message: 'From City, To City, Journey Date, and WhatsApp/Mobile Number are required.',
    });
  }

  const list = readRequests();
  const requestRecord = {
    id: `BUS-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: 'PENDING_ADMIN',
    fromCity: String(fromCity).trim(),
    toCity: String(toCity).trim(),
    journeyDate: String(journeyDate).trim(),
    busType: String(busType || 'AC Sleeper').trim(),
    seatsCount: Number(seatsCount) > 0 ? Number(seatsCount) : 1,
    operatorPreference: String(operatorPreference || '').trim(),
    passengers: Array.isArray(passengers) ? passengers : [],
    customerName: String(customerName || '').trim(),
    customerPhone: String(customerPhone).trim(),
    customerEmail: String(customerEmail || '').trim(),
    notes: String(notes || '').trim(),
  };

  list.unshift(requestRecord);
  writeRequests(list);

  return res.status(201).json({
    success: true,
    message: 'Bus ticket request submitted successfully.',
    request: requestRecord,
  });
});

router.get('/requests', (req, res) => {
  const list = readRequests();
  return res.json({
    success: true,
    count: list.length,
    requests: list,
  });
});

router.patch('/requests/:id/status', (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  const allowed = ['PENDING_ADMIN', 'CONFIRMED', 'CANCELLED'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ success: false, message: 'Invalid status value.' });
  }
  const list = readRequests();
  const idx = list.findIndex((item) => item.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Bus request not found.' });
  }
  list[idx] = { ...list[idx], status, updatedAt: new Date().toISOString() };
  writeRequests(list);
  return res.json({ success: true, request: list[idx] });
});

module.exports = router;
