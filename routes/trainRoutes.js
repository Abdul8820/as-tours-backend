const express = require('express');
const fs = require('fs');
const path = require('path');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', 'data');
const REQUESTS_FILE = path.join(DATA_DIR, 'trainRequests.json');
const ENV_FILE = path.join(__dirname, '..', '.env');

function getRailRadarKey() {
  if (process.env.RAILRADAR_API_KEY && process.env.RAILRADAR_API_KEY.trim()) {
    return process.env.RAILRADAR_API_KEY.trim();
  }
  try {
    if (fs.existsSync(ENV_FILE)) {
      const content = fs.readFileSync(ENV_FILE, 'utf8');
      const match = content.match(/^RAILRADAR_API_KEY=(.+)$/m);
      if (match && match[1]) return match[1].trim();
    }
  } catch {}
  return '';
}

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

router.get('/live/:trainNumber', async (req, res) => {
  const trainNumber = String(req.params.trainNumber || '').trim();
  if (!/^\d{4,6}$/.test(trainNumber)) {
    return res.status(400).json({
      success: false,
      message: 'Please enter a valid 4 to 6 digit Train Number (e.g. 12919).',
    });
  }

  const apiKey = getRailRadarKey();
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      message: 'RAILRADAR_API_KEY is not configured in backend .env.',
    });
  }

  try {
    const response = await fetch(`https://api.railradar.in/v1/trains/${trainNumber}/live`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        message: data?.message || data?.error || `RailRadar API returned status ${response.status}`,
      });
    }

    return res.json({
      success: true,
      trainNumber,
      live: data,
    });
  } catch (err) {
    return res.status(502).json({
      success: false,
      message: 'Unable to fetch live train status right now.',
      error: err.message,
    });
  }
});

router.post('/request', (req, res) => {
  const {
    trainNumber,
    trainName,
    fromStation,
    toStation,
    journeyDate,
    travelClass,
    quota,
    passengers,
    customerName,
    customerPhone,
    customerEmail,
    notes,
  } = req.body || {};

  if (!fromStation || !toStation || !journeyDate || !customerPhone) {
    return res.status(400).json({
      success: false,
      message: 'From Station, To Station, Journey Date, and WhatsApp/Mobile Number are required.',
    });
  }

  const list = readRequests();
  const requestRecord = {
    id: `TRN-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: 'PENDING_ADMIN',
    trainNumber: String(trainNumber || '').trim(),
    trainName: String(trainName || '').trim(),
    fromStation: String(fromStation).trim(),
    toStation: String(toStation).trim(),
    journeyDate: String(journeyDate).trim(),
    travelClass: String(travelClass || '3A').trim(),
    quota: String(quota || 'General').trim(),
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
    message: 'Train ticket request saved for Admin & ready for WhatsApp.',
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

router.patch("/requests/:id/status", (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  const allowed = ["PENDING_ADMIN", "CONFIRMED", "CANCELLED"];
  if (!allowed.includes(status)) {
    return res.status(400).json({ success: false, message: "Invalid status value." });
  }
  const list = readRequests();
  const idx = list.findIndex((item) => item.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, message: "Train request not found." });
  }
  list[idx] = { ...list[idx], status, updatedAt: new Date().toISOString() };
  writeRequests(list);
  return res.json({ success: true, request: list[idx] });
});

module.exports = router;
