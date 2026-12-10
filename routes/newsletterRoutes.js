const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const NewsletterSubscriber = require("../models/NewsletterSubscriber");
const adminAuth = require("../middleware/adminAuth");
const { transporter } = require("../config/email");

const ADMIN_EMAIL = "astravels49@gmail.com";

function unsubscribeUrl(id, token) {
  const base = process.env.PUBLIC_WEBSITE_URL || "https://astoursandtravels.in";
  return `${base}/unsubscribe?id=${id}&token=${token}`;
}

// CUSTOMER: Subscribe
router.post("/subscribe", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const source = req.body.source === "app" ? "app" : "website";

    if (req.body.consent !== true) {
      return res.status(400).json({ success: false, message: "Please provide consent to receive email updates." });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }

    let subscriber = await NewsletterSubscriber.findOne({ email });

    if (subscriber && subscriber.isSubscribed) {
      return res.json({ success: true, message: "You are already subscribed." });
    }

    if (subscriber) {
      subscriber.isSubscribed = true;
      subscriber.source = source;
      subscriber.subscribedAt = new Date();
      subscriber.unsubscribedAt = null;
      await subscriber.save();
    } else {
      subscriber = await NewsletterSubscriber.create({ email, source });
    }

    return res.status(201).json({ success: true, message: "Successfully subscribed to updates." });
  } catch (error) {
    console.error("Newsletter subscribe:", error);
    return res.status(500).json({ success: false, message: "Subscription failed. Please try again." });
  }
});

// CUSTOMER: Unsubscribe using signed token
router.get("/unsubscribe", async (req, res) => {
  try {
    const { id, token } = req.query;
    const secret = process.env.JWT_SECRET;
    if (!id || !token || !secret) {
      return res.status(400).send("Invalid unsubscribe link.");
    }

    const expected = crypto.createHmac("sha256", secret).update(String(id)).digest("hex");
    const a = Buffer.from(String(token));
    const b = Buffer.from(expected);

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(400).send("Invalid unsubscribe link.");
    }

    await NewsletterSubscriber.findByIdAndUpdate(id, {
      isSubscribed: false,
      unsubscribedAt: new Date()
    });

    return res.send("You have been unsubscribed from A S Tours & Travels updates.");
  } catch (error) {
    return res.status(500).send("Unable to process unsubscribe request.");
  }
});

// ADMIN: List subscribers
router.get("/subscribers", adminAuth, async (req, res) => {
  try {
    const subscribers = await NewsletterSubscriber.find({ isSubscribed: true })
      .sort({ subscribedAt: -1 })
      .select("email source preferences subscribedAt");

    return res.json({ success: true, total: subscribers.length, subscribers });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not load subscribers." });
  }
});

// ADMIN: Send newsletter to all or selected subscribers
router.post("/send", adminAuth, async (req, res) => {
  try {
    const subject = String(req.body.subject || "").trim();
    const message = String(req.body.message || "").trim();
    const selectedEmails = Array.isArray(req.body.emails)
      ? req.body.emails.map(e => String(e).trim().toLowerCase()).filter(Boolean)
      : [];

    if (!subject || !message) {
      return res.status(400).json({ success: false, message: "Subject and message are required." });
    }

    let query = { isSubscribed: true };
    if (selectedEmails.length) query.email = { $in: selectedEmails };

    const subscribers = await NewsletterSubscriber.find(query);

    if (!subscribers.length) {
      return res.status(400).json({ success: false, message: "No active subscribers found." });
    }

    const results = await Promise.allSettled(subscribers.map(async subscriber => {
      const token = crypto.createHmac("sha256", process.env.JWT_SECRET)
        .update(String(subscriber._id)).digest("hex");

      const url = unsubscribeUrl(subscriber._id, token);
      return transporter.sendMail({
        from: `"A S Tours & Travels" <${process.env.EMAIL_USER}>`,
        to: subscriber.email,
        subject,
        text: `${message}\n\nUnsubscribe: ${url}`,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>A S Tours & Travels</h2><div>${message.split("\n").map(line => `<p>${line.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</p>`).join("")}</div><hr/><p style="font-size:12px;color:#777">You received this because you subscribed to our updates. <a href="${url}">Unsubscribe</a></p></div>`
      });
    }));

    const sent = results.filter(r => r.status === "fulfilled").length;
    const failed = results.length - sent;

    return res.json({
      success: true,
      total: subscribers.length,
      sent,
      failed,
      message: `Newsletter sent to ${sent} subscribers.`
    });
  } catch (error) {
    console.error("Newsletter send:", error);
    return res.status(500).json({ success: false, message: "Newsletter sending failed." });
  }
});

module.exports = router;
