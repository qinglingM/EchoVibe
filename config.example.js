/* ==========================================================================
   EchoVibe Config - copy this file to config.js for local development.
   ========================================================================== */

const ECHOV_CONFIG = {
  // Gemini API
  // Gemini API key must be configured on the server as GEMINI_API_KEY.
  GEMINI_API_KEY: "",
  GEMINI_MODEL: "gemini-2.5-flash",
  GEMINI_ENDPOINT: "https://generativelanguage.googleapis.com/v1beta/models",
  GEMINI_PROXY_ENDPOINT: "/api/analyze-audio",

  // Firebase config
  FIREBASE: {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT.firebasestorage.app",
    messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
    appId: "YOUR_FIREBASE_APP_ID",
    measurementId: "YOUR_MEASUREMENT_ID"
  },

  // Microphone capture settings
  MIC: {
    CHUNK_DURATION_MS: 3000,
    COOLDOWN_MS: 1500,
    SAMPLE_RATE: 44100,
    FFT_SIZE: 2048,
    SMOOTHING: 0.22
  },

  API_TIMEOUT_MS: 20000,
  SEMANTIC_MIN_INTERVAL_MS: 12000,
  SEMANTIC_SIGNIFICANT_DELTA: 0.34
};
