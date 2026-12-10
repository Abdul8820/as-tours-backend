 
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
});

async function sendOTPEmail(email, otp) {
  return transporter.sendMail({
    from: `"A S Tours & Travels" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: "Your A S Tours & Travels Verification OTP",
    text: `Your verification OTP is ${otp}. It expires in 5 minutes. Do not share this OTP with anyone.`,
    html: `
      <div style="font-family:Arial;padding:20px">
        <h2>A S Tours & Travels</h2>
        <p>Your email verification OTP is:</p>
        <h1 style="letter-spacing:8px">${otp}</h1>
        <p>This OTP expires in 5 minutes.</p>
        <p>Do not share this OTP with anyone.</p>
      </div>
    `,
  });
}

module.exports = { transporter, sendOTPEmail };
