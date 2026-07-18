/**
 * config/index.js
 *
 * Central config for the voice agent.
 * All tuneable constants in one place — no magic numbers scattered in code.
 */

module.exports = {
  stt: {
    language: 'hi-IN',                // Primary language; mr-IN is alternative
    silenceEnergyThreshold: 5,        // Energy below this = silence (0-128 scale)
    silenceTimeoutMs: 1500,           // ms of silence before triggering onSpeechEnd
    confidenceThreshold: 0.60,        // Below this → ask caller to repeat
  },

  tts: {
    language: 'hi-IN',                // Switch to 'mr-IN' if ward is Marathi-dominant
  },

  // Prompts — all in Hindi/Marathi
  // Keep them SHORT — caller is on a phone, not reading a screen
  prompts: {
    greeting:
      'नमस्कार, BMC जल तक्रार सेवेत आपले स्वागत आहे. कृपया आपली तक्रार सांगा.',
      // "Welcome to BMC water complaint service. Please describe your complaint."

    didNotCatch:
      'माफ करा, मला नीट ऐकू आले नाही. कृपया पुन्हा सांगा.',
      // "Sorry, I didn't hear you clearly. Please say that again."

    transferring:
      'मी तुम्हाला आमच्या अधिकाऱ्याशी जोडत आहे. कृपया थांबा.',
      // "I am connecting you to our officer. Please hold."

    complaintConfirmation:
      'तुमची तक्रार नोंदवली गेली आहे. तक्रार क्रमांक {COMPLAINT_ID} आहे. ' +
      'तुम्हाला SMS येईल. धन्यवाद.',
      // "Your complaint has been registered. Complaint number is {COMPLAINT_ID}. You will receive an SMS. Thank you."

    // DTMF fallback prompts — used when voice STT keeps failing
    dtmfFallback: {
      ward:
        'कृपया तुमचा वॉर्ड क्रमांक डायल करा आणि # दाबा. उदा: 1 2 #',
        // "Please dial your ward number and press #. E.g. 1 2 #"
      category:
        'तक्रारीचा प्रकार: टँकर नाही आल्यास 1, उशिरासाठी 2, पाण्याची गुणवत्तेसाठी 3 दाबा.',
        // "For complaint type: press 1 tanker not arrived, 2 for delay, 3 for water quality."
    },
  },

  sms: {
    transferMessage:
      'तुमची BMC तक्रार प्रक्रियेत आहे. पुढील मदतीसाठी 1916 वर कॉल करा.',

    complaintReceivedMessage:
      'तुमची BMC तक्रार नोंदवली आहे. ट्रॅकिंगसाठी: https://bmc.gov.in/track',
  },
};
