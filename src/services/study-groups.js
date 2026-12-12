'use strict';

const {
  searchOpenGroups,
  findGroupMembership,
  isGroupMember,
  joinGroup,
  leaveGroup,
  listStudentGroups,
  createStudyGroup,
  updateStudyGroup,
  cancelStudyGroup,
} = require('../data/study-groups');
const { AppError } = require('../errors');
const { randomUUID } = require('node:crypto');

const normalizeFilter = (value) => typeof value === 'string' ? value.trim().slice(0, 100) : '';

const normalizeGroupInput = (input = {}) => {
  const course = typeof input.course === 'string' ? input.course.trim().slice(0, 100) : '';
  const topic = typeof input.topic === 'string' ? input.topic.trim().slice(0, 100) : '';
  let publicSummary = '';
  if (typeof input.publicSummary === 'string') {
    publicSummary = input.publicSummary.trim().slice(0, 500);
  } else if (typeof input.public_summary === 'string') {
    publicSummary = input.public_summary.trim().slice(0, 500);
  }
  let meetingAt = '';
  if (typeof input.meetingAt === 'string') {
    meetingAt = input.meetingAt;
  } else if (typeof input.meeting_at === 'string') {
    meetingAt = input.meeting_at;
  }
  const capacity = Number(input.capacity);
  if (!course || !topic || !publicSummary || !meetingAt) {
    throw new AppError(400, 'Course, topic, public summary and meeting time are required.');
  }
  const meetingDate = new Date(meetingAt);
  if (Number.isNaN(meetingDate.valueOf()) || meetingDate.valueOf() <= Date.now()) {
    throw new AppError(400, 'Meeting time must be a valid future date.');
  }
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 20) {
    throw new AppError(400, 'Capacity must be an integer from 2 to 20.');
  }
  return { course, topic, publicSummary, meetingAt: meetingDate.toISOString(), capacity };
};

const seatsLeft = (group) => ({
  id: group.id,
  remaining_seats: Math.max(group.capacity - Number(group.membership_count), 0),
});

const search = async (pool, filters = {}) => {
  const groups = await searchOpenGroups(pool, {
    course: normalizeFilter(filters.course),
    topic: normalizeFilter(filters.topic),
    studentId: typeof filters.studentId === 'string' ? filters.studentId : '',
  });

  return groups.map(({ membership_count: membershipCount, ...group }) => ({
    ...group,
    remaining_seats: Math.max(group.capacity - Number(membershipCount), 0),
  }));
};

const join = async (pool, studentId, groupId) => {
  if (typeof studentId !== 'string' || typeof groupId !== 'string') {
    throw new AppError(401, 'Sign in to join a study group.');
  }
  const group = await findGroupMembership(pool, groupId);
  if (!group || group.status !== 'open') {
    throw new AppError(404, 'That study group is not open.');
  }
  // Joining twice is not an error and takes no second seat.
  if (await isGroupMember(pool, groupId, studentId)) return seatsLeft(group);
  if (Number(group.membership_count) >= group.capacity) {
    throw new AppError(409, 'This study group is full.');
  }
  if (new Date(group.meeting_at).valueOf() <= Date.now()) {
    throw new AppError(409, 'This study session has already started.');
  }
  // The database has the last word: another student may have taken the last seat meanwhile (R1).
  if (!await joinGroup(pool, groupId, studentId)) {
    throw new AppError(409, 'This study group is full.');
  }
  return seatsLeft(await findGroupMembership(pool, groupId));
};

const leave = async (pool, studentId, groupId) => {
  if (typeof studentId !== 'string' || typeof groupId !== 'string') {
    throw new AppError(401, 'Sign in to leave a study group.');
  }
  const group = await findGroupMembership(pool, groupId);
  if (!group) throw new AppError(404, 'That study group was not found.');
  if (!await isGroupMember(pool, groupId, studentId)) {
    throw new AppError(404, 'You are not a member of this study group.');
  }
  await leaveGroup(pool, groupId, studentId);
  const updated = await findGroupMembership(pool, groupId);
  return {
    id: updated.id,
    remaining_seats: Math.max(updated.capacity - Number(updated.membership_count), 0),
  };
};

const get = async (pool, studentId, groupId) => {
  if (!studentId) throw new AppError(401, 'Sign in to view this study group.');
  const group = await findGroupMembership(pool, groupId);
  if (!group || group.status !== 'open') throw new AppError(404, 'That study group was not found.');
  return {
    id: group.id,
    course: group.course,
    topic: group.topic,
    meeting_at: group.meeting_at,
    remaining_seats: Math.max(group.capacity - Number(group.membership_count), 0),
  };
};

const listMine = async (pool, studentId) => {
  if (!studentId) throw new AppError(401, 'Sign in to list your study groups.');
  return (await listStudentGroups(pool, studentId)).map(({ membership_count: membershipCount, ...group }) => ({
    ...group,
    remaining_seats: Math.max(group.capacity - Number(membershipCount), 0),
  }));
};

const create = async (pool, studentId, input) => {
  if (!studentId) throw new AppError(401, 'Sign in to create a study group.');
  const group = normalizeGroupInput(input);
  const id = randomUUID();
  const slug = `${group.topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${id.slice(0, 8)}`;
  return createStudyGroup(pool, { id, slug, ...group, ownerId: studentId });
};

const assertOwner = (group, studentId) => {
  if (!group) throw new AppError(404, 'That study group was not found.');
  if (group.owner_id !== studentId) throw new AppError(403, 'Only the group owner can change this group.');
};

const edit = async (pool, studentId, groupId, input) => {
  if (!studentId) throw new AppError(401, 'Sign in to edit a study group.');
  const group = await findGroupMembership(pool, groupId);
  assertOwner(group, studentId);
  if (group.status !== 'open') throw new AppError(409, 'A cancelled group cannot be edited.');
  const updates = normalizeGroupInput(input);
  const members = Number(group.membership_count);
  if (updates.capacity < members) {
    throw new AppError(409, `Capacity cannot be lower than the ${members} students already in the group.`);
  }
  return updateStudyGroup(pool, groupId, updates);
};

const cancel = async (pool, studentId, groupId) => {
  if (!studentId) throw new AppError(401, 'Sign in to cancel a study group.');
  const group = await findGroupMembership(pool, groupId);
  assertOwner(group, studentId);
  return cancelStudyGroup(pool, groupId);
};

module.exports = { search, join, leave, get, listMine, create, edit, cancel };
