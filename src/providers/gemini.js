'use strict';

// The one file that knows the model provider (Google Gemini).
// gemini-2.5-flash stopped answering new API keys (HTTP 404), so the model is named once,
// here. A pinned, non-preview model: "latest" aliases can be slow and change under us.
const MODEL = 'gemini-3.1-flash-lite';

// The key comes from GEMINI_API_KEY, travels in a header and is never logged.
// Every call gives up after 5 seconds; the caller falls back to plain matching.
const geminiClient = async (payload) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      // In a header, not the URL (R10): URLs end up in proxy and access logs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw new Error(`Gemini returned ${response.status}`);
  return response.json();
};

module.exports = { geminiClient, MODEL };
