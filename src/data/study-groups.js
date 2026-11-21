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

  const studentJoin = filters.studentId
    ? `, EXISTS (
         SELECT 1 FROM memberships current_membership
          WHERE current_membership.group_id = g.id
            AND current_membership.student_id = $${values.length + 1}
       ) AS is_joined`
    : '';
  if (filters.studentId) values.push(filters.studentId);

  const { rows } = await pool.query(
    `SELECT g.id, g.course, g.topic, g.public_summary, g.meeting_at,
            g.capacity, COUNT(m.student_id)::INTEGER AS membership_count
            ${studentJoin}
     FROM study_groups g
     LEFT JOIN memberships m ON m.group_id = g.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY g.id, g.course, g.topic, g.public_summary, g.meeting_at, g.capacity
     ORDER BY g.meeting_at ASC`,
    values,
  );

  return rows;
};

const findGroupMembership = async (pool, groupId) => {
  const { rows } = await pool.query(
    `SELECT g.id, g.course, g.topic, g.public_summary, g.meeting_at,
            g.capacity, g.status, g.owner_id,
            COUNT(m.student_id)::INTEGER AS membership_count
       FROM study_groups g
       LEFT JOIN memberships m ON m.group_id = g.id
      WHERE g.id = $1
      GROUP BY g.id, g.course, g.topic, g.public_summary, g.meeting_at,
               g.capacity, g.status, g.owner_id`,
    [groupId],
  );
  return rows[0] ?? null;
};

const isGroupMember = async (pool, groupId, studentId) => {
  const { rows } = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM memberships
        WHERE group_id = $1 AND student_id = $2
     ) AS is_member`,
    [groupId, studentId],
  );
  return Boolean(rows[0]?.is_member);
};

const addMembership = async (pool, groupId, studentId) => {
  await pool.query(
    `INSERT INTO memberships (group_id, student_id)
     VALUES ($1, $2)
     ON CONFLICT (group_id, student_id) DO NOTHING`,
    [groupId, studentId],
  );
};

const removeMembership = async (pool, groupId, studentId) => {
  await pool.query(
    `DELETE FROM memberships WHERE group_id = $1 AND student_id = $2`,
    [groupId, studentId],
  );
};

const listStudentGroups = async (pool, studentId) => {
  const { rows } = await pool.query(
    `SELECT g.id, g.course, g.topic, g.public_summary, g.meeting_at,
            g.capacity, g.owner_id,
            COUNT(m.student_id)::INTEGER AS membership_count
       FROM study_groups g
       JOIN memberships joined ON joined.group_id = g.id AND joined.student_id = $1
       LEFT JOIN memberships m ON m.group_id = g.id
      WHERE g.status = 'open'
      GROUP BY g.id, g.course, g.topic, g.public_summary, g.meeting_at,
               g.capacity, g.owner_id
      ORDER BY g.meeting_at ASC`,
    [studentId],
  );
  return rows;
};

module.exports = {
  searchOpenGroups,
  findGroupMembership,
  isGroupMember,
  addMembership,
  removeMembership,
  listStudentGroups,
};
