import { describe, expect, it } from 'vitest';
import { Role, TicketStatus } from '../../src/generated/prisma/enums.js';
import {
  canAddInternalNote,
  canAssign,
  canManageTicket,
  canReply,
  canViewInternalNotes,
  canViewTicket,
  type Actor,
  type TicketScope,
} from '../../src/modules/tickets/ticket.policy.js';

const customer: Actor = { id: 'cust-1', role: Role.CUSTOMER };
const otherCustomer: Actor = { id: 'cust-2', role: Role.CUSTOMER };
const agent1: Actor = { id: 'agent-1', role: Role.AGENT };
const agent2: Actor = { id: 'agent-2', role: Role.AGENT };
const admin: Actor = { id: 'admin-1', role: Role.ADMIN };
const stranger: Actor = { id: 'x', role: 'SUPERUSER' as unknown as Role };

// A ticket owned by cust-1. Override fields per test.
const ticket = (overrides: Partial<TicketScope> = {}): TicketScope => ({
  customerId: 'cust-1',
  assignedAgentId: null,
  status: TicketStatus.OPEN,
  ...overrides,
});

const assignedToAgent1 = ticket({ assignedAgentId: 'agent-1', status: TicketStatus.IN_PROGRESS });
const closed = ticket({ assignedAgentId: 'agent-1', status: TicketStatus.CLOSED });

type Case = [string, Actor, TicketScope, boolean];

describe('canViewTicket', () => {
  const cases: Case[] = [
    ['customer views own ticket', customer, ticket(), true],
    ['customer views own assigned ticket', customer, assignedToAgent1, true],
    ["customer cannot view another customer's ticket", otherCustomer, ticket(), false],
    ['agent views an unassigned ticket', agent1, ticket(), true],
    ['agent views a ticket assigned to them', agent1, assignedToAgent1, true],
    ['agent cannot view a ticket assigned to another agent', agent2, assignedToAgent1, false],
    ['admin views an unassigned ticket', admin, ticket(), true],
    ['admin views any assigned ticket', admin, assignedToAgent1, true],
    ['an unknown role fails closed', stranger, ticket(), false],
  ];
  it.each(cases)('%s', (_label, actor, t, expected) => {
    expect(canViewTicket(actor, t)).toBe(expected);
  });
});

describe('canManageTicket (status, priority, category)', () => {
  const cases: Case[] = [
    ['customer never manages, even their own ticket', customer, assignedToAgent1, false],
    ['assigned agent manages', agent1, assignedToAgent1, true],
    ['other agent cannot manage', agent2, assignedToAgent1, false],
    ['agent cannot manage an unassigned ticket', agent1, ticket(), false],
    ['admin manages any ticket', admin, assignedToAgent1, true],
    ['admin manages an unassigned ticket', admin, ticket(), true],
    ['an unknown role fails closed', stranger, assignedToAgent1, false],
  ];
  it.each(cases)('%s', (_label, actor, t, expected) => {
    expect(canManageTicket(actor, t)).toBe(expected);
  });
});

describe('internal notes', () => {
  const viewCases: Case[] = [
    ['customer can never read notes, even on their own ticket', customer, assignedToAgent1, false],
    ['assigned agent reads notes', agent1, assignedToAgent1, true],
    ['agent can read notes on an unassigned ticket', agent1, ticket(), true],
    ['other agent cannot read notes', agent2, assignedToAgent1, false],
    ['admin reads notes', admin, assignedToAgent1, true],
  ];
  it.each(viewCases)('view: %s', (_label, actor, t, expected) => {
    expect(canViewInternalNotes(actor, t)).toBe(expected);
  });

  const addCases: Case[] = [
    ['customer cannot add a note', customer, assignedToAgent1, false],
    ['assigned agent adds a note', agent1, assignedToAgent1, true],
    ['agent cannot add a note to an unassigned ticket', agent1, ticket(), false],
    ['other agent cannot add a note', agent2, assignedToAgent1, false],
    ['admin adds a note', admin, assignedToAgent1, true],
  ];
  it.each(addCases)('add: %s', (_label, actor, t, expected) => {
    expect(canAddInternalNote(actor, t)).toBe(expected);
  });
});

describe('canReply', () => {
  const cases: Case[] = [
    ['owner replies', customer, assignedToAgent1, true],
    ['another customer cannot reply', otherCustomer, assignedToAgent1, false],
    ['assigned agent replies', agent1, assignedToAgent1, true],
    ['other agent cannot reply', agent2, assignedToAgent1, false],
    ['agent cannot reply to an unassigned ticket', agent1, ticket(), false],
    ['admin replies', admin, assignedToAgent1, true],
    ['nobody replies to a closed ticket (owner)', customer, closed, false],
    ['nobody replies to a closed ticket (agent)', agent1, closed, false],
    ['nobody replies to a closed ticket (admin)', admin, closed, false],
    ['an unknown role fails closed', stranger, assignedToAgent1, false],
  ];
  it.each(cases)('%s', (_label, actor, t, expected) => {
    expect(canReply(actor, t)).toBe(expected);
  });
});

describe('canAssign', () => {
  type AssignCase = [string, Actor, TicketScope, string | null, boolean];
  const cases: AssignCase[] = [
    ['admin assigns an unassigned ticket', admin, ticket(), 'agent-1', true],
    ['admin reassigns a ticket', admin, assignedToAgent1, 'agent-2', true],
    ['admin unassigns a ticket', admin, assignedToAgent1, null, true],
    ['agent claims an unassigned ticket', agent1, ticket(), 'agent-1', true],
    ['agent cannot assign an unassigned ticket to another agent', agent1, ticket(), 'agent-2', false],
    ['agent cannot take a ticket that is already assigned', agent2, assignedToAgent1, 'agent-2', false],
    ['agent cannot unassign themselves', agent1, assignedToAgent1, null, false],
    ['customer cannot assign', customer, ticket(), 'agent-1', false],
    ['nobody can assign a closed ticket (admin)', admin, closed, 'agent-2', false],
    ['nobody can assign a closed ticket (agent)', agent1, ticket({ status: TicketStatus.CLOSED }), 'agent-1', false],
    ['an unknown role fails closed', stranger, ticket(), 'agent-1', false],
  ];
  it.each(cases)('%s', (_label, actor, t, target, expected) => {
    expect(canAssign(actor, t, target)).toBe(expected);
  });
});