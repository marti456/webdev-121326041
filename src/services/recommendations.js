'use strict';

const { AppError } = require('../errors');
const { searchOpenGroups } = require('../data/study-groups');
const { geminiClient } = require('../providers/gemini');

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

// Course, topic and time come from the database, never from the model, so the screen can
// name each suggested group without trusting a word the model wrote except its reason.
const withDetails = (items, groups) => {
  const byId = new Map(groups.map((group) => [group.id, group]));
  return items.map((item) => {
    const { course, topic, meeting_at: meetingAt } = byId.get(item.id);
    return { ...item, course, topic, meeting_at: meetingAt };
  });
};

// Models often wrap JSON in a ```json fence even when told not to. Take what is between the
// outermost braces; what comes out is still validated against real groups below.
const readJson = (text) => {
  const start = String(text).indexOf('{');
  const end = String(text).lastIndexOf('}');
  return JSON.parse(String(text).slice(start, end + 1));
};

// A short code for why the model was not used, safe to show: it never holds the key or the prompt.
const fallbackReasonOf = (error) => {
  if (/not configured/i.test(error.message)) return 'not_configured';
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout';
  const status = /^Gemini returned (\d{3})$/.exec(error.message);
  return status ? `provider_${status[1]}` : 'invalid_output';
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
      // JSON only: without this, 3 of 4 replies in a direct test came wrapped in a code fence.
      generationConfig: { responseMimeType: 'application/json' },
    });
    const text = response?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = readJson(text);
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
      recommendations: withDetails(recommendations, publicGroups),
      fallback: false,
    };
  } catch (error) {
    // The reason only: no prompt, no key. Without this a retired model looks like "Gemini is busy".
    console.error('Gemini recommendation failed, using fallback:', error.message);
    return {
      recommendations: withDetails(deterministicMatches(publicGroups, [course, ...normalizedTopics]), publicGroups),
      fallback: true,
      fallbackReason: fallbackReasonOf(error),
    };
  }
};

module.exports = { recommend, deterministicMatches, geminiClient };
