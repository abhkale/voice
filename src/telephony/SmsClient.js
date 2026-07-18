/**
 * SmsClient.js
 * Sends SMS via Exotel SMS API after a call ends
 * (complaint ID + tracking link, or helpline number on transfer).
 */

const axios = require('axios');

class SmsClient {
  async send(to, message) {
    try {
      await axios.post(
        `https://api.exotel.com/v1/Accounts/${process.env.EXOTEL_SID}/Sms/send`,
        new URLSearchParams({
          From: process.env.EXOTEL_SENDER_ID,
          To: to,
          Body: message,
        }),
        {
          auth: {
            username: process.env.EXOTEL_API_KEY,
            password: process.env.EXOTEL_API_TOKEN,
          },
        }
      );
      console.log(`[SMS] Sent to ${to}`);
    } catch (err) {
      console.error(`[SMS] Failed to send to ${to}:`, err.message);
    }
  }
}

module.exports = { SmsClient };
