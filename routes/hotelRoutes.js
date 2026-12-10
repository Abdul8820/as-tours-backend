const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const REQUESTS_FILE = path.join(DATA_DIR, 'hotelRequests.json');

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
    city,
    checkInDate,
    checkOutDate,
    roomsCount,
    adultsCount,
    childrenCount,
    hotelPreference,
    roomType,
    customerName,
    customerPhone,
    customerEmail,
    notes,
  } = req.body || {};

  if (!city || !checkInDate || !checkOutDate || !customerPhone) {
    return res.status(400).json({
      success: false,
      message: 'City/Destination, Check-in Date, Check-out Date, and WhatsApp/Mobile Number are required.',
    });
  }

  const list = readRequests();
  const requestRecord = {
    id: `HTL-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: 'PENDING_ADMIN',
    city: String(city).trim(),
    checkInDate: String(checkInDate).trim(),
    checkOutDate: String(checkOutDate).trim(),
    roomsCount: Number(roomsCount) > 0 ? Number(roomsCount) : 1,
    adultsCount: Number(adultsCount) > 0 ? Number(adultsCount) : 2,
    childrenCount: Number(childrenCount) >= 0 ? Number(childrenCount) : 0,
    hotelPreference: String(hotelPreference || '').trim(),
    roomType: String(roomType || 'Standard / Deluxe').trim(),
    customerName: String(customerName || '').trim(),
    customerPhone: String(customerPhone).trim(),
    customerEmail: String(customerEmail || '').trim(),
    notes: String(notes || '').trim(),
  };

  list.unshift(requestRecord);
  writeRequests(list);

  return res.status(201).json({
    success: true,
    message: 'Hotel booking request submitted successfully.',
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
    return res.status(404).json({ success: false, message: 'Hotel request not found.' });
  }
  list[idx] = { ...list[idx], status, updatedAt: new Date().toISOString() };
  writeRequests(list);
  return res.json({ success: true, request: list[idx] });
});

module.exports = router;
