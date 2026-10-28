'use strict';

const { searchOpenGroups } = require('../data/study-groups');

const normalizeFilter = (value) => typeof value === 'string' ? value.trim().slice(0, 100) : '';

const search = async (pool, filters = {}) => {
  const groups = await searchOpenGroups(pool, {
    course: normalizeFilter(filters.course),
    topic: normalizeFilter(filters.topic),
  });

  return groups.map(({ membership_count: membershipCount, ...group }) => ({
    ...group,
    remaining_seats: Math.max(group.capacity - Number(membershipCount), 0),
  }));
};

module.exports = { search };
