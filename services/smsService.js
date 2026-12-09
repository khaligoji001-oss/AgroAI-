// Africa's Talking refuses to initialise without real credentials, which
// would otherwise crash the whole server at startup. Guard against that so
// the dashboard/API still work even before SMS is configured; sendSMS()
// will just log a clear error and return false until .env has real values.
let AT = null;
if (process.env.AT_USERNAME && process.env.AT_API_KEY) {
    AT = require('africastalking')({
        apiKey: process.env.AT_API_KEY,
        username: process.env.AT_USERNAME
    });
} else {
    console.warn('SMS disabled: set AT_USERNAME and AT_API_KEY in .env to enable sending.');
}

// Generate a rule-based warning from raw weather numbers.
// Used as a quick, deterministic backup check alongside the main
// AI-generated advisory in server.js (not a replacement for it).
function generateSMSWarning(temperature, humidity, condition) {
    condition = (condition || '').toLowerCase();

    if (condition.includes('heavy rain') || condition.includes('thunderstorm')) {
        return 'WEATHER WARNING: Heavy rainfall or thunderstorm detected. Protect crops and avoid farm activities.';
    }

    if (temperature >= 35) {
        return 'WEATHER WARNING: Very high temperature detected. Ensure crops have enough water.';
    }

    if (humidity >= 90) {
        return 'WEATHER WARNING: Very high humidity detected. Monitor crops for fungal diseases.';
    }

    return null;
}

// Send a single SMS via Africa's Talking.
async function sendSMS(phoneNumber, message) {
    if (!AT) {
        console.log('SMS not sent (no Africa\'s Talking credentials configured):', phoneNumber);
        return false;
    }
    try {
        const response = await AT.SMS.send({
            to: [phoneNumber],
            message: String(message).slice(0, 320),
            ...(process.env.AT_SENDER ? { from: process.env.AT_SENDER } : {})
        });

        console.log('SMS SENT:', JSON.stringify(response));
        return true;
    } catch (error) {
        console.log('SMS ERROR:');
        console.log('MESSAGE:', error.message);
        return false;
    }
}

module.exports = {
    sendSMS,
    generateSMSWarning
};