import React from 'react';

const h = React.createElement;

const formatMeetingTime = (meetingAt) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(meetingAt));

export default function GroupResults({ groups, loading, onClear, user, membershipAction, onJoin, onLeave, onEdit, onCancel }) {
  if (loading) return h('p', { className: 'state-card', role: 'status' }, 'Finding open groups…');

  if (groups.length === 0) {
    return h('div', { className: 'state-card empty' },
      h('span', { className: 'empty-icon', 'aria-hidden': 'true' }, '⌕'),
      h('h3', null, 'No groups match those filters yet'),
      h('p', null, 'Try a different course or topic to see more study sessions.'),
      h('button', { className: 'button button-outline', onClick: onClear }, 'Change filters'),
    );
  }

  return h('div', { className: 'group-list' }, groups.map((group) =>
    h('article', { className: 'group-card', key: group.id },
      h('div', { className: 'card-topline' },
        h('span', { className: 'course-tag' }, group.course),
        h('span', { className: 'seats' }, `${group.remaining_seats} seats left`),
      ),
      h('h3', null, group.topic),
      h('p', { className: 'summary' }, group.public_summary),
      h('div', { className: 'card-footer' },
        h('time', { dateTime: group.meeting_at }, formatMeetingTime(group.meeting_at)),
        h('span', null, `Capacity ${group.capacity}`),
      ),
      user && h('button', {
        className: 'button button-outline',
        type: 'button',
        disabled: membershipAction === group.id,
        onClick: () => group.is_joined ? onLeave(group.id) : onJoin(group.id),
      }, membershipAction === group.id
        ? 'Please wait…'
        : group.is_joined ? 'Leave group' : 'Join group'),
      // Only the owner sees these; the server refuses anyone else with 403 anyway.
      user && group.is_owner && h('div', { className: 'owner-actions' },
        h('button', { className: 'text-button', type: 'button', onClick: () => onEdit(group) }, 'Edit'),
        h('button', { className: 'text-button danger', type: 'button', onClick: () => onCancel(group) }, 'Cancel group'),
      ),
    ),
  ));
}
