'use strict';

const searchOpenGroups = async (pool, filters) => {
  const conditions = ["g.status = 'open'"];
  const values = [];

  for (const [field, column] of [['course', 'g.course'], ['topic', 'g.topic']]) {
    if (filters[field]) {
      values.push(`%${filters[field]}%`);
      conditions.push(`${column} ILIKE $${values.length}`);
    }
  }

  const { rows } = await pool.query(
    `SELECT g.id, g.course, g.topic, g.public_summary, g.meeting_at,
            g.capacity, COUNT(m.student_id)::INTEGER AS membership_count
     FROM study_groups g
     LEFT JOIN memberships m ON m.group_id = g.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY g.id, g.course, g.topic, g.public_summary, g.meeting_at, g.capacity
     ORDER BY g.meeting_at ASC`,
    values,
  );

  return rows;
};

module.exports = { searchOpenGroups };
