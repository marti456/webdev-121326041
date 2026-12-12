'use strict';

const { AppError } = require('../errors');
const { searchOpenGroups } = require('../data/study-groups');

const deterministicMatches = (groups, topics) => {
  const wanted = topics.map((topic) => topic.toLowerCase());
  return groups
    .filter((group) => wanted.some((topic) =>
      group.course.toLowerCase().includes(topic)
      || group.topic.toLowerCase().includes(topic),
    ))
    .map((group) => ({
      id: group.id,
      reason: `Suggestion based on matching course or topic: ${group.topic}`,
    }));
};

const geminiClient = async (payload) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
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

const recommend = async (pool, course, topics, client = geminiClient) => {
  if (typeof course !== 'string' || course.trim().length === 0) {
    throw new AppError(400, 'Choose a course for recommendations.');
  }
  const normalizedTopics = (Array.isArray(topics) ? topics : [])
    .filter((topic) => typeof topic === 'string' && topic.trim())
    .map((topic) => topic.trim().slice(0, 100));
  const groups = await searchOpenGroups(pool, { course: course.trim(), topic: '', studentId: '' });
  const publicGroups = groups.map((group) => ({
    id: group.id,
    course: group.course,
    topic: group.topic,
    meeting_at: group.meeting_at,
  }));

  try {
    const response = await client({
      contents: [{
        parts: [{
          text: `Choose existing group IDs for course ${course}. Topics: ${normalizedTopics.join(', ') || 'none'}.
Groups: ${JSON.stringify(publicGroups)}. Return JSON as {"recommendations":[{"id":"...","reason":"..."}]}.`,
        }],
      }],
    });
    const text = response?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = JSON.parse(text);
    const existingIds = new Set(publicGroups.map((group) => group.id));
    // Keep only groups that exist and are open, and a reason of at most 200 characters (R10):
    // the reason is model text, shown to other students, so it gets no room to run long.
    const recommendations = Array.isArray(parsed?.recommendations)
      ? parsed.recommendations
        .filter((item) => item && existingIds.has(item.id) && typeof item.reason === 'string' && item.reason.trim())
        .map((item) => ({ id: item.id, reason: item.reason.trim().slice(0, 200) }))
      : [];
    if (recommendations.length === 0) throw new Error('No valid Gemini group IDs');
    return {
      recommendations,
      fallback: false,
    };
  } catch {
    return {
      recommendations: deterministicMatches(publicGroups, [course, ...normalizedTopics]),
      fallback: true,
    };
  }
};

module.exports = { recommend, deterministicMatches, geminiClient };
