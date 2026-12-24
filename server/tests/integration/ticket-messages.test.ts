import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { ActivityType, Role, TicketStatus } from '../../src/generated/prisma/enums.js';
import { authHeader, createTestTicket, createTestUser, resetDatabase } from '../helpers/db.js';

const app = createApp();

type TestUser = Awaited<ReturnType<typeof createTestUser>>['user'];

let custA: TestUser;
let custB: TestUser;
let agent1: TestUser;
let agent2: TestUser;
let admin: TestUser;

const as = (user: TestUser) => ({ Authorization: authHeader(user) });

const send = (user: TestUser, ticketId: string, kind: 'messages' | 'notes', body: object) =>
  request(app).post(`/api/tickets/${ticketId}/${kind}`).set(as(user)).send(body);

// A ticket owned by customer A, assigned to agent 1 unless told otherwise.
async function makeTicket(status: TicketStatus = TicketStatus.IN_PROGRESS, assigned = true) {
  return createTestTicket({
    customerId: custA.id,
    assignedAgentId: assigned ? agent1.id : null,
    status,
  });
}

const messageCount = (ticketId: string) => prisma.ticketMessage.count({ where: { ticketId } });
const noteCount = (ticketId: string) => prisma.internalNote.count({ where: { ticketId } });
const activityTypes = async (ticketId: string, type: ActivityType) =>
  prisma.ticketActivity.findMany({ where: { ticketId, type }, orderBy: { createdAt: 'asc' } });

beforeEach(async () => {
  await resetDatabase();
  custA = (await createTestUser({ name: 'Customer A', role: Role.CUSTOMER })).user;
  custB = (await createTestUser({ name: 'Customer B', role: Role.CUSTOMER })).user;
  agent1 = (await createTestUser({ name: 'Agent One', role: Role.AGENT })).user;
  agent2 = (await createTestUser({ name: 'Agent Two', role: Role.AGENT })).user;
  admin = (await createTestUser({ name: 'Admin Person', role: Role.ADMIN })).user;
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ---------- replies ----------

describe('POST /api/tickets/:id/messages', () => {
  it('lets the owner reply and records the message and its history entry', async () => {
    const ticket = await makeTicket();
    const res = await send(custA, ticket.id, 'messages', { body: 'Any update on this?' });

    expect(res.status).toBe(201);
    expect(res.body.data.message).toMatchObject({
      body: 'Any update on this?',
      author: { id: custA.id, name: 'Customer A', role: 'CUSTOMER' },
    });
    expect(res.body.data.ticket.status).toBe('IN_PROGRESS');

    expect(await messageCount(ticket.id)).toBe(1);
    const added = await activityTypes(ticket.id, ActivityType.MESSAGE_ADDED);
    expect(added).toHaveLength(1);
    expect(added[0].actorId).toBe(custA.id);
  });

  it('bumps the ticket updatedAt', async () => {
    const ticket = await makeTicket();
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });
    const before = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });

    await send(custA, ticket.id, 'messages', { body: 'Hello again' });

    const after = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });

  const reopenCases: Array<[string, TicketStatus, boolean, TicketStatus]> = [
    ['a waiting ticket with an agent', TicketStatus.WAITING_FOR_CUSTOMER, true, TicketStatus.IN_PROGRESS],
    ['a waiting ticket without an agent', TicketStatus.WAITING_FOR_CUSTOMER, false, TicketStatus.OPEN],
    ['a resolved ticket with an agent', TicketStatus.RESOLVED, true, TicketStatus.IN_PROGRESS],
    ['a resolved ticket without an agent', TicketStatus.RESOLVED, false, TicketStatus.OPEN],
  ];

  it.each(reopenCases)('a customer reply reopens %s', async (_label, from, assigned, expected) => {
    const ticket = await makeTicket(from, assigned);
    if (from === TicketStatus.RESOLVED) {
      await prisma.ticket.update({ where: { id: ticket.id }, data: { resolvedAt: new Date() } });
    }

    const res = await send(custA, ticket.id, 'messages', { body: 'The problem is back' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticket.status).toBe(expected);

    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row.status).toBe(expected);
    expect(row.resolvedAt).toBeNull();
    expect(row.closedAt).toBeNull();

    const changes = await activityTypes(ticket.id, ActivityType.STATUS_CHANGED);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ oldValue: from, newValue: expected, actorId: custA.id });
  });

  it('does not log a status change when a customer replies to an open ticket', async () => {
    const ticket = await makeTicket(TicketStatus.OPEN, false);
    const res = await send(custA, ticket.id, 'messages', { body: 'Just checking in' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticket.status).toBe('OPEN');
    expect(await activityTypes(ticket.id, ActivityType.STATUS_CHANGED)).toHaveLength(0);
  });

  it('lets the assigned agent reply without changing the status', async () => {
    const ticket = await makeTicket(TicketStatus.WAITING_FOR_CUSTOMER);
    const res = await send(agent1, ticket.id, 'messages', { body: 'Could you send a screenshot?' });
    expect(res.status).toBe(201);
    expect(res.body.data.message.author).toEqual({ id: agent1.id, name: 'Agent One', role: 'AGENT' });
    expect(res.body.data.ticket.status).toBe('WAITING_FOR_CUSTOMER');
    expect(await activityTypes(ticket.id, ActivityType.STATUS_CHANGED)).toHaveLength(0);
  });

  it('lets an admin reply to any open ticket', async () => {
    const ticket = await makeTicket(TicketStatus.IN_PROGRESS, false);
    const res = await send(admin, ticket.id, 'messages', { body: 'Admin follow-up' });
    expect(res.status).toBe(201);
    expect(res.body.data.message.author.role).toBe('ADMIN');
  });

  it.each(['another customer', 'another agent'] as const)(
    'answers 404 for %s and stores nothing',
    async (who) => {
      const ticket = await makeTicket();
      const user = who === 'another customer' ? custB : agent2;
      const res = await send(user, ticket.id, 'messages', { body: 'I should not be here' });
      expect(res.status).toBe(404);
      expect(await messageCount(ticket.id)).toBe(0);
    },
  );

  it('forbids an agent from replying to an unassigned queue ticket', async () => {
    const ticket = await makeTicket(TicketStatus.OPEN, false);
    const res = await send(agent1, ticket.id, 'messages', { body: 'Not mine yet' });
    expect(res.status).toBe(403);
    expect(await messageCount(ticket.id)).toBe(0);
  });

  it.each(['owner', 'agent', 'admin'] as const)(
    'answers 409 when the %s replies to a closed ticket',
    async (who) => {
      const ticket = await makeTicket(TicketStatus.CLOSED);
      const user = who === 'owner' ? custA : who === 'agent' ? agent1 : admin;
      const res = await send(user, ticket.id, 'messages', { body: 'One more thing' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This ticket is closed and cannot receive new messages');
      expect(await messageCount(ticket.id)).toBe(0);
    },
  );

  it('requires a login', async () => {
    const ticket = await makeTicket();
    const res = await request(app).post(`/api/tickets/${ticket.id}/messages`).send({ body: 'Hi' });
    expect(res.status).toBe(401);
  });

  it('answers 404 for a ticket that does not exist and 400 for a malformed id', async () => {
    const missing = await send(admin, randomUUID(), 'messages', { body: 'Hello' });
    expect(missing.status).toBe(404);

    const malformed = await send(admin, 'not-a-uuid', 'messages', { body: 'Hello' });
    expect(malformed.status).toBe(400);
  });

  const invalidBodies: Array<[string, object]> = [
    ['an empty message', { body: '' }],
    ['a whitespace-only message', { body: '     ' }],
    ['a message over 5000 characters', { body: 'M'.repeat(5001) }],
    ['a missing body field', {}],
    ['a body that is not text', { body: 123 }],
  ];

  it.each(invalidBodies)('rejects %s with 400', async (_label, payload) => {
    const ticket = await makeTicket();
    const res = await send(custA, ticket.id, 'messages', payload);
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('body');
    expect(await messageCount(ticket.id)).toBe(0);
  });

  it.each([1, 5000])('accepts a message of exactly %i characters', async (length) => {
    const ticket = await makeTicket();
    const res = await send(custA, ticket.id, 'messages', { body: 'M'.repeat(length) });
    expect(res.status).toBe(201);
  });

  it('trims whitespace around the message', async () => {
    const ticket = await makeTicket();
    const res = await send(custA, ticket.id, 'messages', { body: '   Padded text   ' });
    expect(res.body.data.message.body).toBe('Padded text');
  });

  it('shows new messages in order in the ticket detail and logs them in the customer history', async () => {
    const ticket = await makeTicket();
    await send(custA, ticket.id, 'messages', { body: 'First' });
    await send(agent1, ticket.id, 'messages', { body: 'Second' });

    const detail = await request(app).get(`/api/tickets/${ticket.id}`).set(as(custA));
    expect(detail.body.data.ticket.messages.map((m: { body: string }) => m.body)).toEqual([
      'First',
      'Second',
    ]);

    const history = await request(app).get(`/api/tickets/${ticket.id}/activity`).set(as(custA));
    const types = history.body.data.activity.map((a: { type: string }) => a.type);
    expect(types.filter((t: string) => t === 'MESSAGE_ADDED')).toHaveLength(2);
  });
});

// ---------- internal notes ----------

describe('POST /api/tickets/:id/notes', () => {
  it('lets the assigned agent add a note and records it in the history', async () => {
    const ticket = await makeTicket();
    const res = await send(agent1, ticket.id, 'notes', { body: 'Checked the logs, looks like a timeout' });

    expect(res.status).toBe(201);
    expect(res.body.data.note).toMatchObject({
      body: 'Checked the logs, looks like a timeout',
      author: { id: agent1.id, name: 'Agent One' },
    });
    expect(await noteCount(ticket.id)).toBe(1);

    const added = await activityTypes(ticket.id, ActivityType.NOTE_ADDED);
    expect(added).toHaveLength(1);
    expect(added[0].actorId).toBe(agent1.id);
  });

  it('does not change the ticket status or updatedAt', async () => {
    const ticket = await makeTicket();
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });
    const before = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });

    await send(agent1, ticket.id, 'notes', { body: 'Internal thought' });

    const after = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(after.status).toBe(before.status);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it.each([true, false])('lets an admin add a note (ticket assigned: %s)', async (assigned) => {
    const ticket = await makeTicket(TicketStatus.IN_PROGRESS, assigned);
    const res = await send(admin, ticket.id, 'notes', { body: 'Admin note' });
    expect(res.status).toBe(201);
  });

  it('lets an admin add a note to a closed ticket', async () => {
    const ticket = await makeTicket(TicketStatus.CLOSED);
    const res = await send(admin, ticket.id, 'notes', { body: 'Post-mortem note' });
    expect(res.status).toBe(201);
  });

  it('forbids the ticket owner from adding a note', async () => {
    const ticket = await makeTicket();
    const res = await send(custA, ticket.id, 'notes', { body: 'My own note' });
    expect(res.status).toBe(403);
    expect(await noteCount(ticket.id)).toBe(0);
  });

  it('forbids an agent from adding a note to an unassigned ticket', async () => {
    const ticket = await makeTicket(TicketStatus.OPEN, false);
    const res = await send(agent1, ticket.id, 'notes', { body: 'Not mine yet' });
    expect(res.status).toBe(403);
    expect(await noteCount(ticket.id)).toBe(0);
  });

  it.each(['another customer', 'another agent'] as const)(
    'answers 404 for %s and stores nothing',
    async (who) => {
      const ticket = await makeTicket();
      const user = who === 'another customer' ? custB : agent2;
      const res = await send(user, ticket.id, 'notes', { body: 'Should not work' });
      expect(res.status).toBe(404);
      expect(await noteCount(ticket.id)).toBe(0);
    },
  );

  it('keeps a note hidden from the customer everywhere, and visible to staff', async () => {
    const ticket = await makeTicket();
    await send(agent1, ticket.id, 'notes', { body: 'TOP-SECRET-NOTE' });

    const customerDetail = await request(app).get(`/api/tickets/${ticket.id}`).set(as(custA));
    expect(JSON.stringify(customerDetail.body)).not.toContain('TOP-SECRET-NOTE');

    const customerHistory = await request(app).get(`/api/tickets/${ticket.id}/activity`).set(as(custA));
    const customerTypes = customerHistory.body.data.activity.map((a: { type: string }) => a.type);
    expect(customerTypes).not.toContain('NOTE_ADDED');

    const agentDetail = await request(app).get(`/api/tickets/${ticket.id}`).set(as(agent1));
    expect(agentDetail.body.data.ticket.internalNotes[0].body).toBe('TOP-SECRET-NOTE');
  });

  const invalidBodies: Array<[string, object]> = [
    ['an empty note', { body: '' }],
    ['a whitespace-only note', { body: '   ' }],
    ['a note over 5000 characters', { body: 'N'.repeat(5001) }],
    ['a missing body field', {}],
  ];

  it.each(invalidBodies)('rejects %s with 400', async (_label, payload) => {
    const ticket = await makeTicket();
    const res = await send(agent1, ticket.id, 'notes', payload);
    expect(res.status).toBe(400);
    expect(await noteCount(ticket.id)).toBe(0);
  });

  it('accepts a note of exactly 5000 characters', async () => {
    const ticket = await makeTicket();
    const res = await send(agent1, ticket.id, 'notes', { body: 'N'.repeat(5000) });
    expect(res.status).toBe(201);
  });

  it('requires a login', async () => {
    const ticket = await makeTicket();
    const res = await request(app).post(`/api/tickets/${ticket.id}/notes`).send({ body: 'Hi' });
    expect(res.status).toBe(401);
  });
});