import { TicketStatus } from '../../generated/prisma/enums.js';

const S = TicketStatus;

const ALLOWED_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  [S.OPEN]: [S.IN_PROGRESS, S.WAITING_FOR_CUSTOMER, S.RESOLVED, S.CLOSED],
  [S.IN_PROGRESS]: [S.WAITING_FOR_CUSTOMER, S.RESOLVED, S.CLOSED],
  [S.WAITING_FOR_CUSTOMER]: [S.IN_PROGRESS, S.RESOLVED, S.CLOSED],
  [S.RESOLVED]: [S.OPEN, S.IN_PROGRESS, S.CLOSED],
  [S.CLOSED]: [],
};

// Statuses that only make sense when someone is actually working the ticket.
const REQUIRES_ASSIGNEE: ReadonlySet<TicketStatus> = new Set<TicketStatus>([
  S.IN_PROGRESS,
  S.WAITING_FOR_CUSTOMER,
  S.RESOLVED,
]);

export type TransitionResult = { ok: true } | { ok: false; reason: string };

const label = (status: TicketStatus) => status.toLowerCase().replaceAll('_', ' ');

export function getAllowedTransitions(from: TicketStatus): readonly TicketStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

export function validateTransition(
  from: TicketStatus,
  to: TicketStatus,
  hasAssignee: boolean,
): TransitionResult {
  if (from === to) {
    return { ok: false, reason: `The ticket is already ${label(from)}` };
  }
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: `A ticket cannot move from ${label(from)} to ${label(to)}` };
  }
  if (REQUIRES_ASSIGNEE.has(to) && !hasAssignee) {
    return { ok: false, reason: `Assign the ticket to an agent before marking it ${label(to)}` };
  }
  return { ok: true };
}

// The timestamp changes that go with a status change.
export function statusTimestamps(
  to: TicketStatus,
  now: Date,
): { resolvedAt?: Date | null; closedAt?: Date | null } {
  if (to === S.RESOLVED) return { resolvedAt: now, closedAt: null };
  if (to === S.CLOSED) return { closedAt: now }; // resolvedAt stays as it was
  return { resolvedAt: null, closedAt: null }; // reopened
}

// A customer replying to a waiting or resolved ticket reopens it automatically.
export function statusAfterCustomerReply(current: TicketStatus, hasAssignee: boolean): TicketStatus {
  if (current === S.WAITING_FOR_CUSTOMER || current === S.RESOLVED) {
    return hasAssignee ? S.IN_PROGRESS : S.OPEN;
  }
  return current;
}