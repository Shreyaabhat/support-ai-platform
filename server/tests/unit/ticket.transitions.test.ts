import { describe, expect, it } from 'vitest';
import { TicketStatus } from '../../src/generated/prisma/enums.js';
import {
  getAllowedTransitions,
  statusAfterCustomerReply,
  statusTimestamps,
  validateTransition,
} from '../../src/modules/tickets/ticket.transitions.js';

const S = TicketStatus;
const allStatuses = Object.values(TicketStatus);

describe('validateTransition: allowed moves (ticket has an agent)', () => {
  const allowed: Array<[TicketStatus, TicketStatus]> = [
    [S.OPEN, S.IN_PROGRESS],
    [S.OPEN, S.WAITING_FOR_CUSTOMER],
    [S.OPEN, S.RESOLVED],
    [S.OPEN, S.CLOSED],
    [S.IN_PROGRESS, S.WAITING_FOR_CUSTOMER],
    [S.IN_PROGRESS, S.RESOLVED],
    [S.IN_PROGRESS, S.CLOSED],
    [S.WAITING_FOR_CUSTOMER, S.IN_PROGRESS],
    [S.WAITING_FOR_CUSTOMER, S.RESOLVED],
    [S.WAITING_FOR_CUSTOMER, S.CLOSED],
    [S.RESOLVED, S.OPEN],
    [S.RESOLVED, S.IN_PROGRESS],
    [S.RESOLVED, S.CLOSED],
  ];
  it.each(allowed)('%s to %s', (from, to) => {
    expect(validateTransition(from, to, true)).toEqual({ ok: true });
  });
});

describe('validateTransition: forbidden moves', () => {
  const forbidden: Array<[TicketStatus, TicketStatus]> = [
    [S.CLOSED, S.OPEN],
    [S.CLOSED, S.IN_PROGRESS],
    [S.CLOSED, S.WAITING_FOR_CUSTOMER],
    [S.CLOSED, S.RESOLVED],
    [S.IN_PROGRESS, S.OPEN],
    [S.WAITING_FOR_CUSTOMER, S.OPEN],
    [S.RESOLVED, S.WAITING_FOR_CUSTOMER],
  ];
  it.each(forbidden)('%s to %s is rejected', (from, to) => {
    const result = validateTransition(from, to, true);
    expect(result.ok).toBe(false);
  });

  it.each(allStatuses)('%s to itself is rejected', (status) => {
    const result = validateTransition(status, status, true);
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('already') });
  });

  it('a closed ticket cannot go anywhere', () => {
    expect(getAllowedTransitions(S.CLOSED)).toEqual([]);
    for (const to of allStatuses) {
      expect(validateTransition(S.CLOSED, to, true).ok).toBe(false);
    }
  });
});

describe('validateTransition: assignee requirement', () => {
  it.each([S.IN_PROGRESS, S.WAITING_FOR_CUSTOMER, S.RESOLVED])(
    'OPEN to %s needs an assigned agent',
    (to) => {
      const result = validateTransition(S.OPEN, to, false);
      expect(result).toEqual({ ok: false, reason: expect.stringContaining('Assign the ticket') });
    },
  );

  it('closing a ticket does not need an assigned agent', () => {
    expect(validateTransition(S.OPEN, S.CLOSED, false)).toEqual({ ok: true });
  });

  it('reopening a resolved ticket to OPEN does not need an agent', () => {
    expect(validateTransition(S.RESOLVED, S.OPEN, false)).toEqual({ ok: true });
  });

  it('reopening a resolved ticket to IN_PROGRESS does need an agent', () => {
    expect(validateTransition(S.RESOLVED, S.IN_PROGRESS, false).ok).toBe(false);
  });
});

describe('getAllowedTransitions', () => {
  it('lists what the UI may offer next', () => {
    expect(getAllowedTransitions(S.OPEN)).toEqual([
      S.IN_PROGRESS,
      S.WAITING_FOR_CUSTOMER,
      S.RESOLVED,
      S.CLOSED,
    ]);
  });

  it('never lists the current status as a next step', () => {
    for (const status of allStatuses) {
      expect(getAllowedTransitions(status)).not.toContain(status);
    }
  });
});

describe('statusTimestamps', () => {
  const now = new Date('2026-06-01T10:00:00.000Z');

  it('resolving sets resolvedAt and clears closedAt', () => {
    expect(statusTimestamps(S.RESOLVED, now)).toEqual({ resolvedAt: now, closedAt: null });
  });

  it('closing sets closedAt and does not touch resolvedAt', () => {
    const patch = statusTimestamps(S.CLOSED, now);
    expect(patch).toEqual({ closedAt: now });
    expect(patch).not.toHaveProperty('resolvedAt');
  });

  it.each([S.OPEN, S.IN_PROGRESS, S.WAITING_FOR_CUSTOMER])(
    'moving to %s clears both timestamps',
    (to) => {
      expect(statusTimestamps(to, now)).toEqual({ resolvedAt: null, closedAt: null });
    },
  );
});

describe('statusAfterCustomerReply', () => {
  it('reopens a waiting ticket to IN_PROGRESS when an agent is assigned', () => {
    expect(statusAfterCustomerReply(S.WAITING_FOR_CUSTOMER, true)).toBe(S.IN_PROGRESS);
  });

  it('reopens a resolved ticket to IN_PROGRESS when an agent is assigned', () => {
    expect(statusAfterCustomerReply(S.RESOLVED, true)).toBe(S.IN_PROGRESS);
  });

  it('falls back to OPEN when nobody is assigned', () => {
    expect(statusAfterCustomerReply(S.WAITING_FOR_CUSTOMER, false)).toBe(S.OPEN);
    expect(statusAfterCustomerReply(S.RESOLVED, false)).toBe(S.OPEN);
  });

  it.each([S.OPEN, S.IN_PROGRESS, S.CLOSED])('leaves %s unchanged', (status) => {
    expect(statusAfterCustomerReply(status, true)).toBe(status);
    expect(statusAfterCustomerReply(status, false)).toBe(status);
  });
});