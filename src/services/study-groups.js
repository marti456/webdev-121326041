'use strict';

const {
  searchOpenGroups,
  findGroupMembership,
  isGroupMember,
  addMembership,
  removeMembership,
  listStudentGroups,
} = require('../data/study-groups');
const { AppError } = require('../errors');

const normalizeFilter = (value) => typeof value === 'string' ? value.trim().slice(0, 100) : '';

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
  if (Number(group.membership_count) >= group.capacity) {
    throw new AppError(409, 'This study group is full.');
  }
  await addMembership(pool, groupId, studentId);
  const updated = await findGroupMembership(pool, groupId);
  return {
    id: updated.id,
    remaining_seats: Math.max(updated.capacity - Number(updated.membership_count), 0),
  };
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
  await removeMembership(pool, groupId, studentId);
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

module.exports = { search, join, leave, get, listMine };
