import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import {
  ActivityType,
  Role,
  TicketCategory,
  TicketPriority,
  TicketStatus,
} from '../../src/generated/prisma/enums.js';
import { canViewTicket } from '../../src/modules/tickets/ticket.policy.js';
import { authHeader, createTestTicket, createTestUser, resetDatabase } from '../helpers/db.js';

const app = createApp();

type TestUser = Awaited<ReturnType<typeof createTestUser>>['user'];
type TestTicket = Awaited<ReturnType<typeof createTestTicket>>;

let custA: TestUser;
let custB: TestUser;
let agent1: TestUser;
let agent2: TestUser;
let admin: TestUser;

let tA1: TestTicket; // customer A, unassigned, OPEN, MEDIUM
let tA2: TestTicket; // customer A, agent 1, IN_PROGRESS, HIGH, technical
let tB1: TestTicket; // customer B, unassigned, OPEN, MEDIUM, billing
let tB2: TestTicket; // customer B, agent 2, RESOLVED, LOW, billing

const as = (user: TestUser) => ({ Authorization: authHeader(user) });

const idsOf = (res: { body: { data: { items: Array<{ id: string }> } } }) =>
  res.body.data.items.map((item) => item.id);

beforeEach(async () => {
  await resetDatabase();

  custA = (await createTestUser({ name: 'Customer A', role: Role.CUSTOMER })).user;
  custB = (await createTestUser({ name: 'Customer B', role: Role.CUSTOMER })).user;
  agent1 = (await createTestUser({ name: 'Agent One', role: Role.AGENT })).user;
  agent2 = (await createTestUser({ name: 'Agent Two', role: Role.AGENT })).user;
  admin = (await createTestUser({ name: 'Admin Person', role: Role.ADMIN })).user;

  tA1 = await createTestTicket({ customerId: custA.id, subject: 'Printer will not connect' });
  tA2 = await createTestTicket({
    customerId: custA.id,
    assignedAgentId: agent1.id,
    status: TicketStatus.IN_PROGRESS,
    priority: TicketPriority.HIGH,
    category: TicketCategory.TECHNICAL_ISSUE,
    subject: 'Dashboard is slow',
  });
  tB1 = await createTestTicket({
    customerId: custB.id,
    category: TicketCategory.BILLING,
    subject: 'Invoice question',
  });
  tB2 = await createTestTicket({
    customerId: custB.id,
    assignedAgentId: agent2.id,
    status: TicketStatus.RESOLVED,
    priority: TicketPriority.LOW,
    category: TicketCategory.BILLING,
    subject: 'Refund processed',
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ---------- create ----------

describe('POST /api/tickets', () => {
  const validTicket = {
    subject: 'Cannot export my report',
    description: 'Exporting to PDF fails with an error message.',
    category: 'TECHNICAL_ISSUE',
  };

  it('lets a customer create a ticket with safe defaults', async () => {
    const res = await request(app).post('/api/tickets').set(as(custA)).send(validTicket);

    expect(res.status).toBe(201);
    const ticket = res.body.data.ticket;
    expect(ticket).toMatchObject({
      subject: validTicket.subject,
      description: validTicket.description,
      category: 'TECHNICAL_ISSUE',
      priority: 'MEDIUM',
      status: 'OPEN',
      assignedAgent: null,
      messageCount: 0,
    });
    expect(ticket.customer).toEqual({ id: custA.id, name: custA.name });
    expect(typeof ticket.ticketNumber).toBe('number');

    const activities = await prisma.ticketActivity.findMany({ where: { ticketId: ticket.id } });
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ type: 'TICKET_CREATED', actorId: custA.id });
  });

  it('defaults the category to OTHER', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(custA))
      .send({ subject: 'Just a question', description: 'I have a general question.' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticket.category).toBe('OTHER');
  });

  it('ignores priority, status, owner and assignee sent in the body', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(custA))
      .send({
        ...validTicket,
        priority: 'CRITICAL',
        status: 'CLOSED',
        customerId: custB.id,
        assignedAgentId: agent1.id,
      });
    expect(res.status).toBe(201);
    const ticket = res.body.data.ticket;
    expect(ticket.priority).toBe('MEDIUM');
    expect(ticket.status).toBe('OPEN');
    expect(ticket.customer.id).toBe(custA.id);
    expect(ticket.assignedAgent).toBeNull();

    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row.customerId).toBe(custA.id);
    expect(row.assignedAgentId).toBeNull();
  });

  it('trims whitespace around the subject', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(custA))
      .send({ ...validTicket, subject: '  Padded subject  ' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticket.subject).toBe('Padded subject');
  });

  it.each(['agent1', 'admin'] as const)('forbids %s from creating tickets', async (who) => {
    const user = who === 'agent1' ? agent1 : admin;
    const res = await request(app).post('/api/tickets').set(as(user)).send(validTicket);
    expect(res.status).toBe(403);
    expect(await prisma.ticket.count()).toBe(4);
  });

  it('requires a login', async () => {
    const res = await request(app).post('/api/tickets').send(validTicket);
    expect(res.status).toBe(401);
  });

  const invalidCases: Array<[string, Record<string, unknown>, string]> = [
    ['a subject of 4 characters', { subject: 'Help' }, 'subject'],
    ['a blank subject', { subject: '     ' }, 'subject'],
    ['a subject over 150 characters', { subject: 'S'.repeat(151) }, 'subject'],
    ['a description of 9 characters', { description: 'Too short' }, 'description'],
    ['a description over 5000 characters', { description: 'D'.repeat(5001) }, 'description'],
    ['an unknown category', { category: 'MAGIC' }, 'category'],
  ];

  it.each(invalidCases)('rejects %s with 400', async (_label, override, field) => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(custA))
      .send({ ...validTicket, ...override });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty(field);
    expect(await prisma.ticket.count()).toBe(4);
  });

  const boundaryCases: Array<[string, Record<string, unknown>]> = [
    ['a subject of exactly 5 characters', { subject: 'Hello' }],
    ['a subject of exactly 150 characters', { subject: 'S'.repeat(150) }],
    ['a description of exactly 10 characters', { description: '0123456789' }],
    ['a description of exactly 5000 characters', { description: 'D'.repeat(5000) }],
  ];

  it.each(boundaryCases)('accepts %s', async (_label, override) => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(custA))
      .send({ ...validTicket, ...override });
    expect(res.status).toBe(201);
  });
});

// ---------- list ----------

describe('GET /api/tickets: who sees what', () => {
  it('shows a customer only their own tickets', async () => {
    const res = await request(app).get('/api/tickets').set(as(custA));
    expect(res.status).toBe(200);
    expect(idsOf(res).sort()).toEqual([tA1.id, tA2.id].sort());
  });

  it('shows an agent the unassigned queue plus their own tickets', async () => {
    const res = await request(app).get('/api/tickets').set(as(agent1));
    expect(idsOf(res).sort()).toEqual([tA1.id, tA2.id, tB1.id].sort());
  });

  it('shows an admin everything', async () => {
    const res = await request(app).get('/api/tickets').set(as(admin));
    expect(idsOf(res).sort()).toEqual([tA1.id, tA2.id, tB1.id, tB2.id].sort());
  });

  it('returns exactly the tickets canViewTicket allows, for every user', async () => {
    const all = await prisma.ticket.findMany({
      select: { id: true, customerId: true, assignedAgentId: true, status: true },
    });
    for (const user of [custA, custB, agent1, agent2, admin]) {
      const expected = all
        .filter((t) => canViewTicket({ id: user.id, role: user.role }, t))
        .map((t) => t.id)
        .sort();
      const res = await request(app).get('/api/tickets').query({ pageSize: 50 }).set(as(user));
      expect(res.status).toBe(200);
      expect(idsOf(res).sort()).toEqual(expected);
    }
  });

  it('keeps search from reaching other customers tickets', async () => {
    const res = await request(app).get('/api/tickets').query({ search: 'Printer' }).set(as(custB));
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([]);
  });

  it('requires a login', async () => {
    const res = await request(app).get('/api/tickets');
    expect(res.status).toBe(401);
  });

  it('does not put descriptions or AI fields in list items', async () => {
    const res = await request(app).get('/api/tickets').set(as(admin));
    const first = res.body.data.items[0];
    expect(first).not.toHaveProperty('description');
    expect(first).not.toHaveProperty('sentiment');
    expect(first).not.toHaveProperty('aiSummary');
    expect(first).toHaveProperty('messageCount');
  });
});

describe('GET /api/tickets: pagination', () => {
  it('splits results into pages with no gaps or duplicates', async () => {
    for (let i = 0; i < 23; i++) {
      await createTestTicket({ customerId: custA.id, subject: `Bulk ticket ${i}` });
    }

    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await request(app)
        .get('/api/tickets')
        .query({ page, pageSize: 10 })
        .set(as(custA));
      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(page === 3 ? 5 : 10);
      expect(res.body.data.pagination).toEqual({
        page,
        pageSize: 10,
        totalItems: 25,
        totalPages: 3,
      });
      seen.push(...idsOf(res));
    }
    expect(new Set(seen).size).toBe(25);
  });

  it('returns an empty page past the end, with correct totals', async () => {
    const res = await request(app).get('/api/tickets').query({ page: 5 }).set(as(custA));
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.pagination).toMatchObject({ page: 5, totalItems: 2, totalPages: 1 });
  });

  it('uses defaults of page 1 and 10 per page', async () => {
    const res = await request(app).get('/api/tickets').set(as(admin));
    expect(res.body.data.pagination).toMatchObject({ page: 1, pageSize: 10 });
  });

  it.each([1, 50])('accepts a pageSize of %i', async (pageSize) => {
    const res = await request(app).get('/api/tickets').query({ pageSize }).set(as(admin));
    expect(res.status).toBe(200);
  });

  const badQueries: Array<[string, Record<string, string>]> = [
    ['page 0', { page: '0' }],
    ['a negative page', { page: '-1' }],
    ['a non-numeric page', { page: 'abc' }],
    ['pageSize 0', { pageSize: '0' }],
    ['pageSize 51', { pageSize: '51' }],
    ['an unknown status', { status: 'NOPE' }],
    ['an unknown priority', { priority: 'URGENT' }],
    ['an unknown category', { category: 'MAGIC' }],
    ['an unknown sort', { sort: 'random' }],
    ['an invalid agentId', { agentId: 'not-a-uuid' }],
    ['an invalid assigned value', { assigned: 'everyone' }],
  ];

  it.each(badQueries)('rejects %s with 400', async (_label, query) => {
    const res = await request(app).get('/api/tickets').query(query).set(as(admin));
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Validation failed');
  });
});

describe('GET /api/tickets: filters, search and sorting', () => {
  it('filters by status, priority and category', async () => {
    const byStatus = await request(app)
      .get('/api/tickets')
      .query({ status: 'RESOLVED' })
      .set(as(admin));
    expect(idsOf(byStatus)).toEqual([tB2.id]);

    const byPriority = await request(app)
      .get('/api/tickets')
      .query({ priority: 'HIGH' })
      .set(as(admin));
    expect(idsOf(byPriority)).toEqual([tA2.id]);

    const byCategory = await request(app)
      .get('/api/tickets')
      .query({ category: 'BILLING' })
      .set(as(admin));
    expect(idsOf(byCategory).sort()).toEqual([tB1.id, tB2.id].sort());
  });

  it('combines filters', async () => {
    const res = await request(app)
      .get('/api/tickets')
      .query({ status: 'OPEN', category: 'BILLING' })
      .set(as(admin));
    expect(idsOf(res)).toEqual([tB1.id]);
  });

  it('filters by assignment', async () => {
    const mine = await request(app).get('/api/tickets').query({ assigned: 'me' }).set(as(agent1));
    expect(idsOf(mine)).toEqual([tA2.id]);

    const unassigned = await request(app)
      .get('/api/tickets')
      .query({ assigned: 'unassigned' })
      .set(as(agent1));
    expect(idsOf(unassigned).sort()).toEqual([tA1.id, tB1.id].sort());

    const byAgent = await request(app)
      .get('/api/tickets')
      .query({ agentId: agent2.id })
      .set(as(admin));
    expect(idsOf(byAgent)).toEqual([tB2.id]);
  });

  it('does not let an agent see another agents tickets through the agentId filter', async () => {
    const res = await request(app)
      .get('/api/tickets')
      .query({ agentId: agent2.id })
      .set(as(agent1));
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([]);
  });

  it('searches the subject without caring about letter case', async () => {
    const res = await request(app).get('/api/tickets').query({ search: 'PRINTER' }).set(as(custA));
    expect(idsOf(res)).toEqual([tA1.id]);
  });

  it('searches the description too', async () => {
    const ticket = await createTestTicket({
      customerId: custA.id,
      description: 'The router keeps rebooting every hour.',
    });
    const res = await request(app).get('/api/tickets').query({ search: 'rebooting' }).set(as(custA));
    expect(idsOf(res)).toEqual([ticket.id]);
  });

  it.each(['plain', 'hash'] as const)('finds a ticket by its number (%s)', async (style) => {
    const search = style === 'hash' ? `#${tA2.ticketNumber}` : String(tA2.ticketNumber);
    const res = await request(app).get('/api/tickets').query({ search }).set(as(admin));
    expect(idsOf(res)).toEqual([tA2.id]);
  });

  it('returns nothing when the search matches nothing', async () => {
    const res = await request(app)
      .get('/api/tickets')
      .query({ search: 'zzz-no-such-text' })
      .set(as(admin));
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([]);
    expect(res.body.data.pagination.totalItems).toBe(0);
  });

  it('sorts newest first by default, and oldest first on request', async () => {
    const newest = await request(app).get('/api/tickets').set(as(admin));
    expect(idsOf(newest)).toEqual([tB2.id, tB1.id, tA2.id, tA1.id]);

    const oldest = await request(app).get('/api/tickets').query({ sort: 'oldest' }).set(as(admin));
    expect(idsOf(oldest)).toEqual([tA1.id, tA2.id, tB1.id, tB2.id]);
  });

  it('sorts by priority, highest first', async () => {
    const res = await request(app).get('/api/tickets').query({ sort: 'priority' }).set(as(admin));
    // HIGH, then the two MEDIUM tickets (newest first), then LOW.
    expect(idsOf(res)).toEqual([tA2.id, tB1.id, tA1.id, tB2.id]);
  });

  it('puts the most recently updated ticket first', async () => {
    await prisma.ticket.update({ where: { id: tA1.id }, data: { subject: 'Printer still broken' } });
    const res = await request(app)
      .get('/api/tickets')
      .query({ sort: 'recently_updated' })
      .set(as(admin));
    expect(idsOf(res)[0]).toBe(tA1.id);
  });
});

// ---------- detail ----------

describe('GET /api/tickets/:id', () => {
  beforeEach(async () => {
    await prisma.ticketMessage.create({
      data: {
        ticketId: tA2.id,
        authorId: custA.id,
        body: 'First message from the customer',
        createdAt: new Date('2026-01-01T10:00:00.000Z'),
      },
    });
    await prisma.ticketMessage.create({
      data: {
        ticketId: tA2.id,
        authorId: agent1.id,
        body: 'Second message from the agent',
        createdAt: new Date('2026-01-01T10:05:00.000Z'),
      },
    });
    await prisma.internalNote.create({
      data: { ticketId: tA2.id, authorId: agent1.id, body: 'SECRET-NOTE-TEXT' },
    });
  });

  it('shows the owner their ticket and messages in order, without staff-only data', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}`).set(as(custA));
    expect(res.status).toBe(200);

    const ticket = res.body.data.ticket;
    expect(ticket.subject).toBe('Dashboard is slow');
    expect(ticket.messages.map((m: { body: string }) => m.body)).toEqual([
      'First message from the customer',
      'Second message from the agent',
    ]);
    expect(ticket.messages[1].author).toEqual({
      id: agent1.id,
      name: 'Agent One',
      role: 'AGENT',
    });
    expect(ticket).not.toHaveProperty('internalNotes');
    expect(ticket).not.toHaveProperty('ai');
    expect(JSON.stringify(res.body)).not.toContain('SECRET-NOTE-TEXT');
    expect(ticket.permissions).toEqual({
      canReply: true,
      canManage: false,
      canAddInternalNote: false,
    });
    expect(ticket.allowedTransitions).toEqual([]);
  });

  it('shows the assigned agent notes, AI placeholders and allowed next steps', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}`).set(as(agent1));
    expect(res.status).toBe(200);

    const ticket = res.body.data.ticket;
    expect(ticket.internalNotes).toHaveLength(1);
    expect(ticket.internalNotes[0].body).toBe('SECRET-NOTE-TEXT');
    expect(ticket.ai).toEqual({
      suggestedCategory: null,
      suggestedPriority: null,
      sentiment: null,
      summary: null,
      analyzedAt: null,
    });
    expect(ticket.permissions).toEqual({
      canReply: true,
      canManage: true,
      canAddInternalNote: true,
    });
    expect(ticket.allowedTransitions).toEqual(['WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED']);
  });

  it('lets an agent read a queue ticket but not act on it yet', async () => {
    const res = await request(app).get(`/api/tickets/${tA1.id}`).set(as(agent1));
    expect(res.status).toBe(200);
    expect(res.body.data.ticket.permissions).toEqual({
      canReply: false,
      canManage: false,
      canAddInternalNote: false,
    });
    expect(res.body.data.ticket.allowedTransitions).toEqual([]);
  });

  it('shows an admin everything', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.ticket.internalNotes).toHaveLength(1);
    expect(res.body.data.ticket.permissions.canManage).toBe(true);
  });

  it('answers 404 for another customer, identical to a ticket that does not exist', async () => {
    const forbidden = await request(app).get(`/api/tickets/${tA2.id}`).set(as(custB));
    const missing = await request(app).get(`/api/tickets/${randomUUID()}`).set(as(custB));
    expect(forbidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(forbidden.body).toEqual(missing.body);
  });

  it('answers 404 for an agent who does not own the ticket', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}`).set(as(agent2));
    expect(res.status).toBe(404);
  });

  it('rejects a malformed id with 400', async () => {
    const res = await request(app).get('/api/tickets/not-a-uuid').set(as(admin));
    expect(res.status).toBe(400);
  });

  it('requires a login', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}`);
    expect(res.status).toBe(401);
  });
});

// ---------- history ----------

describe('GET /api/tickets/:id/activity', () => {
  beforeEach(async () => {
    await prisma.ticketActivity.createMany({
      data: [
        {
          ticketId: tA2.id,
          actorId: custA.id,
          type: ActivityType.TICKET_CREATED,
          newValue: 'Dashboard is slow',
          createdAt: new Date('2026-01-01T09:00:00.000Z'),
        },
        {
          ticketId: tA2.id,
          actorId: agent1.id,
          type: ActivityType.NOTE_ADDED,
          createdAt: new Date('2026-01-01T09:30:00.000Z'),
        },
        {
          ticketId: tA2.id,
          actorId: agent1.id,
          type: ActivityType.STATUS_CHANGED,
          oldValue: 'OPEN',
          newValue: 'IN_PROGRESS',
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
        },
      ],
    });
  });

  const types = (res: { body: { data: { activity: Array<{ type: string }> } } }) =>
    res.body.data.activity.map((a) => a.type);

  it('shows the customer the history without internal note events', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}/activity`).set(as(custA));
    expect(res.status).toBe(200);
    expect(types(res)).toEqual(['TICKET_CREATED', 'STATUS_CHANGED']);
    expect(res.body.data.activity[1]).toMatchObject({
      oldValue: 'OPEN',
      newValue: 'IN_PROGRESS',
      actor: { id: agent1.id, name: 'Agent One', role: 'AGENT' },
    });
  });

  it('shows staff the full history, oldest first', async () => {
    const res = await request(app).get(`/api/tickets/${tA2.id}/activity`).set(as(agent1));
    expect(types(res)).toEqual(['TICKET_CREATED', 'NOTE_ADDED', 'STATUS_CHANGED']);

    const adminRes = await request(app).get(`/api/tickets/${tA2.id}/activity`).set(as(admin));
    expect(types(adminRes)).toEqual(['TICKET_CREATED', 'NOTE_ADDED', 'STATUS_CHANGED']);
  });

  it('answers 404 for users who may not see the ticket', async () => {
    const otherCustomer = await request(app).get(`/api/tickets/${tA2.id}/activity`).set(as(custB));
    expect(otherCustomer.status).toBe(404);

    const otherAgent = await request(app).get(`/api/tickets/${tA2.id}/activity`).set(as(agent2));
    expect(otherAgent.status).toBe(404);
  });

  it('rejects a malformed id and a missing token', async () => {
    const badId = await request(app).get('/api/tickets/nope/activity').set(as(admin));
    expect(badId.status).toBe(400);

    const noToken = await request(app).get(`/api/tickets/${tA2.id}/activity`);
    expect(noToken.status).toBe(401);
  });
});