const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
  connectionTimeout: 12000,
  greetingTimeout: 12000,
  socketTimeout: 15000,
});

async function sendOTPEmail(email, otp) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.EMAIL_USER || "astravels49@gmail.com";

  if (apiKey) {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { name: "A S Tours & Travels", email: senderEmail },
        to: [{ email }],
        subject: "Your A S Tours & Travels Verification OTP",
        textContent: `Your verification OTP is ${otp}. It expires in 5 minutes. Do not share this OTP with anyone.`,
        htmlContent: `<div style="font-family:Arial;padding:20px"><h2>A S Tours &amp; Travels</h2><p>Your email verification OTP is:</p><h1 style="letter-spacing:8px">${otp}</h1><p>This OTP expires in 5 minutes.</p></div>`,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Brevo OTP error (${res.status}): ${errText}`);
    }
    return res.json();
  }

  return transporter.sendMail({
    from: `"A S Tours & Travels" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: "Your A S Tours & Travels Verification OTP",
    text: `Your verification OTP is ${otp}. It expires in 5 minutes. Do not share this OTP with anyone.`,
  });
}

module.exports = { transporter, sendOTPEmail };
