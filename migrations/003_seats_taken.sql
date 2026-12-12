-- R1 (Exercise 5 review): a seat counter that PostgreSQL itself keeps within capacity.
-- Joining takes a seat with UPDATE ... WHERE seats_taken < capacity, which locks the group
-- row, so two simultaneous joins for the last seat cannot both succeed.
ALTER TABLE study_groups ADD COLUMN seats_taken INTEGER NOT NULL DEFAULT 0;

UPDATE study_groups
   SET seats_taken = counts.members
  FROM (SELECT group_id, COUNT(*)::INTEGER AS members FROM memberships GROUP BY group_id) AS counts
 WHERE counts.group_id = study_groups.id;

ALTER TABLE study_groups
  ADD CONSTRAINT study_groups_seats_within_capacity CHECK (seats_taken >= 0 AND seats_taken <= capacity);
