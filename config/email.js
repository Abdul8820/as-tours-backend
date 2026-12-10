async function sendOTPEmail(email, otp) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.EMAIL_USER || "astravels49@gmail.com";

  if (!apiKey) {
    throw new Error("BREVO_API_KEY is missing in environment variables");
  }

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: {
        name: "A S Tours & Travels",
        email: senderEmail,
      },
      to: [{ email }],
      subject: "Your A S Tours & Travels Verification OTP",
      textContent: `Your verification OTP is ${otp}. It expires in 5 minutes. Do not share this OTP with anyone.`,
      htmlContent: `
        <div style="font-family:Arial;padding:20px">
          <h2>A S Tours & Travels</h2>
          <p>Your email verification OTP is:</p>
          <h1 style="letter-spacing:8px">${otp}</h1>
          <p>This OTP expires in 5 minutes.</p>
          <p>Do not share this OTP with anyone.</p>
        </div>
      `,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Brevo API error (${response.status}): ${errText}`);
  }

  return response.json();
}

module.exports = { sendOTPEmail };
