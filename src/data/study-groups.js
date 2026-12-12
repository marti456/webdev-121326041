'use strict';

const searchOpenGroups = async (pool, filters) => {
  // Only groups that are open and whose meeting is still ahead (R4).
  const conditions = ["g.status = 'open'", 'g.meeting_at > NOW()'];
  const values = [];

  for (const [field, column] of [['course', 'g.course'], ['topic', 'g.topic']]) {
    if (filters[field]) {
      values.push(`%${filters[field]}%`);
      conditions.push(`${column} ILIKE $${values.length}`);
    }
  }

  // With a student, a second join tells whether they are in each group (at most one row each).
  let joined = '';
  let mineJoin = '';
  if (filters.studentId) {
    values.push(filters.studentId);
    joined = `, COUNT(mine.student_id) > 0 AS is_joined, (g.owner_id = $${values.length}) AS is_owner`;
    mineJoin = `LEFT JOIN memberships mine ON mine.group_id = g.id AND mine.student_id = $${values.length}`;
  }

  const { rows } = await pool.query(
    `SELECT g.id, g.course, g.topic, g.public_summary, g.meeting_at,
            g.capacity, COUNT(m.student_id)::INTEGER AS membership_count
            ${joined}
     FROM study_groups g
     LEFT JOIN memberships m ON m.group_id = g.id
     ${mineJoin}
     WHERE ${conditions.join(' AND ')}
     GROUP BY g.id, g.course, g.topic, g.public_summary, g.meeting_at, g.capacity, g.owner_id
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

// Runs work(client) inside BEGIN ... COMMIT on one connection; any error rolls it all back.
const inTransaction = async (pool, work) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Takes a seat, then adds the membership, in one transaction. The UPDATE is the guard:
// PostgreSQL locks the group row, so a second join for the last seat waits, re-reads
// seats_taken and matches no row. Returns false when the group is full or not open.
const joinGroup = (pool, groupId, studentId) => inTransaction(pool, async (client) => {
  const seat = await client.query(
    `UPDATE study_groups SET seats_taken = seats_taken + 1
      WHERE id = $1 AND status = 'open' AND seats_taken < capacity
        -- Also counts the real rows, in case a membership was ever added without a seat.
        AND (SELECT COUNT(*) FROM memberships WHERE group_id = $1) < capacity
      RETURNING id`,
    [groupId],
  );
  if (seat.rowCount === 0) return false;
  const added = await client.query(
    `INSERT INTO memberships (group_id, student_id)
     VALUES ($1, $2)
     ON CONFLICT (group_id, student_id) DO NOTHING
     RETURNING student_id`,
    [groupId, studentId],
  );
  // Already a member (a double click): give the seat back.
  if (added.rowCount === 0) {
    await client.query('UPDATE study_groups SET seats_taken = seats_taken - 1 WHERE id = $1', [groupId]);
  }
  return true;
});

// Removes the membership and frees its seat in one transaction.
const leaveGroup = (pool, groupId, studentId) => inTransaction(pool, async (client) => {
  const removed = await client.query(
    'DELETE FROM memberships WHERE group_id = $1 AND student_id = $2 RETURNING student_id',
    [groupId, studentId],
  );
  if (removed.rowCount > 0) {
    await client.query('UPDATE study_groups SET seats_taken = seats_taken - 1 WHERE id = $1', [groupId]);
  }
  return removed.rowCount > 0;
});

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

const createStudyGroup = async (pool, group) => {
  const { rows } = await pool.query(
    `INSERT INTO study_groups
       (id, slug, course, topic, public_summary, meeting_at, capacity, status, owner_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8)
     RETURNING id, slug, course, topic, public_summary, meeting_at, capacity, status, owner_id`,
    [group.id, group.slug, group.course, group.topic, group.publicSummary, group.meetingAt, group.capacity, group.ownerId],
  );
  return rows[0];
};

const updateStudyGroup = async (pool, groupId, updates) => {
  const { rows } = await pool.query(
    `UPDATE study_groups
        SET course = COALESCE($2, course),
            topic = COALESCE($3, topic),
            public_summary = COALESCE($4, public_summary),
            meeting_at = COALESCE($5, meeting_at),
            capacity = COALESCE($6, capacity)
      WHERE id = $1
      RETURNING id, slug, course, topic, public_summary, meeting_at, capacity, status, owner_id`,
    [groupId, updates.course, updates.topic, updates.publicSummary, updates.meetingAt, updates.capacity],
  );
  return rows[0] ?? null;
};

const cancelStudyGroup = async (pool, groupId) => {
  const { rows } = await pool.query(
    `UPDATE study_groups SET status = 'cancelled'
      WHERE id = $1
      RETURNING id, status, owner_id`,
    [groupId],
  );
  return rows[0] ?? null;
};

module.exports = {
  searchOpenGroups,
  findGroupMembership,
  isGroupMember,
  joinGroup,
  leaveGroup,
  listStudentGroups,
  createStudyGroup,
  updateStudyGroup,
  cancelStudyGroup,
};
