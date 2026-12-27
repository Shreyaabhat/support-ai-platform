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
import { getAllowedTransitions } from '../../src/modules/tickets/ticket.transitions.js';
import { authHeader, createTestTicket, createTestUser, resetDatabase } from '../helpers/db.js';

const app = createApp();

type TestUser = Awaited<ReturnType<typeof createTestUser>>['user'];

let custA: TestUser;
let custB: TestUser;
let agent1: TestUser;
let agent2: TestUser;
let admin: TestUser;

const as = (user: TestUser) => ({ Authorization: authHeader(user) });

const setStatus = (user: TestUser, ticketId: string, status: unknown) =>
  request(app).patch(`/api/tickets/${ticketId}/status`).set(as(user)).send({ status });

const updateFields = (user: TestUser, ticketId: string, body: object) =>
  request(app).patch(`/api/tickets/${ticketId}`).set(as(user)).send(body);

const assign = (user: TestUser, ticketId: string, agentId: unknown) =>
  request(app).put(`/api/tickets/${ticketId}/assignee`).set(as(user)).send({ agentId });

interface MakeTicketOptions {
  status?: TicketStatus;
  assigned?: boolean;
  priority?: TicketPriority;
  category?: TicketCategory;
}

// A ticket owned by customer A, assigned to agent 1 and IN_PROGRESS unless told otherwise.
function makeTicket(options: MakeTicketOptions = {}) {
  return createTestTicket({
    customerId: custA.id,
    assignedAgentId: options.assigned === false ? null : agent1.id,
    status: options.status ?? TicketStatus.IN_PROGRESS,
    priority: options.priority,
    category: options.category,
  });
}

const rowOf = (id: string) => prisma.ticket.findUniqueOrThrow({ where: { id } });

const activitiesOf = (ticketId: string, type: ActivityType) =>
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

// ---------- status ----------

const allStatuses = Object.values(TicketStatus);

const allowedPairs = allStatuses.flatMap((from) =>
  getAllowedTransitions(from).map((to): [TicketStatus, TicketStatus] => [from, to]),
);

const forbiddenPairs = allStatuses.flatMap((from) =>
  allStatuses
    .filter((to) => !getAllowedTransitions(from).includes(to))
    .map((to): [TicketStatus, TicketStatus] => [from, to]),
);

describe('PATCH /api/tickets/:id/status', () => {
  it.each(allowedPairs)('the assigned agent moves %s to %s', async (from, to) => {
    const ticket = await makeTicket({ status: from });
    const res = await setStatus(agent1, ticket.id, to);

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.status).toBe(to);

    const row = await rowOf(ticket.id);
    expect(row.status).toBe(to);
    expect(row.closedAt !== null).toBe(to === TicketStatus.CLOSED);
    if (to === TicketStatus.RESOLVED) expect(row.resolvedAt).not.toBeNull();
    if (to !== TicketStatus.RESOLVED && to !== TicketStatus.CLOSED) {
      expect(row.resolvedAt).toBeNull();
    }

    const changes = await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ actorId: agent1.id, oldValue: from, newValue: to });
  });

  it.each(forbiddenPairs)('rejects %s to %s with 409 and changes nothing', async (from, to) => {
    const ticket = await makeTicket({ status: from });
    const res = await setStatus(admin, ticket.id, to);

    expect(res.status).toBe(409);
    expect((await rowOf(ticket.id)).status).toBe(from);
    expect(await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED)).toHaveLength(0);
  });

  it('returns the allowed next steps for the new status', async () => {
    const ticket = await makeTicket();
    const res = await setStatus(agent1, ticket.id, 'RESOLVED');
    expect(res.body.data.ticket.allowedTransitions).toEqual(['OPEN', 'IN_PROGRESS', 'CLOSED']);
  });

  it('keeps resolvedAt empty when a ticket is closed without being resolved', async () => {
    const ticket = await makeTicket();
    const res = await setStatus(agent1, ticket.id, 'CLOSED');
    expect(res.status).toBe(200);
    const row = await rowOf(ticket.id);
    expect(row.resolvedAt).toBeNull();
    expect(row.closedAt).not.toBeNull();
  });

  it('keeps the original resolvedAt when a resolved ticket is closed', async () => {
    const resolvedAt = new Date('2026-01-01T10:00:00.000Z');
    const ticket = await makeTicket({ status: TicketStatus.RESOLVED });
    await prisma.ticket.update({ where: { id: ticket.id }, data: { resolvedAt } });

    const res = await setStatus(agent1, ticket.id, 'CLOSED');
    expect(res.status).toBe(200);
    const row = await rowOf(ticket.id);
    expect(row.resolvedAt?.toISOString()).toBe(resolvedAt.toISOString());
    expect(row.closedAt).not.toBeNull();
  });

  it('clears both timestamps when a resolved ticket is reopened', async () => {
    const ticket = await makeTicket({ status: TicketStatus.RESOLVED });
    await prisma.ticket.update({ where: { id: ticket.id }, data: { resolvedAt: new Date() } });

    const res = await setStatus(agent1, ticket.id, 'OPEN');
    expect(res.status).toBe(200);
    const row = await rowOf(ticket.id);
    expect(row.resolvedAt).toBeNull();
    expect(row.closedAt).toBeNull();
  });

  it('bumps updatedAt', async () => {
    const ticket = await makeTicket();
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });

    await setStatus(agent1, ticket.id, 'WAITING_FOR_CUSTOMER');
    expect((await rowOf(ticket.id)).updatedAt.getTime()).toBeGreaterThan(old.getTime());
  });

  it('lets an admin change the status of an assigned ticket', async () => {
    const ticket = await makeTicket();
    const res = await setStatus(admin, ticket.id, 'RESOLVED');
    expect(res.status).toBe(200);
    const changes = await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED);
    expect(changes[0].actorId).toBe(admin.id);
  });

  it('lets an admin close a ticket nobody is assigned to', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await setStatus(admin, ticket.id, 'CLOSED');
    expect(res.status).toBe(200);
    expect((await rowOf(ticket.id)).status).toBe('CLOSED');
  });

  it('refuses to start work on a ticket with no agent', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await setStatus(admin, ticket.id, 'IN_PROGRESS');
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('Assign the ticket');
    expect((await rowOf(ticket.id)).status).toBe('OPEN');
  });

  it('forbids the ticket owner from changing the status', async () => {
    const ticket = await makeTicket();
    const res = await setStatus(custA, ticket.id, 'CLOSED');
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('You cannot modify this ticket');
    expect((await rowOf(ticket.id)).status).toBe('IN_PROGRESS');
  });

  it('forbids an agent from changing a ticket still in the queue', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await setStatus(agent1, ticket.id, 'CLOSED');
    expect(res.status).toBe(403);
  });

  it.each(['another customer', 'another agent'] as const)(
    'answers 404 for %s and changes nothing',
    async (who) => {
      const ticket = await makeTicket();
      const res = await setStatus(who === 'another customer' ? custB : agent2, ticket.id, 'CLOSED');
      expect(res.status).toBe(404);
      expect((await rowOf(ticket.id)).status).toBe('IN_PROGRESS');
    },
  );

  it.each([
    ['an unknown status', { status: 'DONE' }],
    ['a missing status', {}],
    ['a status that is not text', { status: 5 }],
  ] as Array<[string, object]>)('rejects %s with 400', async (_label, body) => {
    const ticket = await makeTicket();
    const res = await request(app)
      .patch(`/api/tickets/${ticket.id}/status`)
      .set(as(agent1))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('status');
  });

  it('requires a login', async () => {
    const ticket = await makeTicket();
    const res = await request(app).patch(`/api/tickets/${ticket.id}/status`).send({ status: 'OPEN' });
    expect(res.status).toBe(401);
  });

  it('answers 404 for a missing ticket and 400 for a malformed id', async () => {
    expect((await setStatus(admin, randomUUID(), 'CLOSED')).status).toBe(404);
    expect((await setStatus(admin, 'not-a-uuid', 'CLOSED')).status).toBe(400);
  });

  it('lets only one of two simultaneous identical updates succeed', async () => {
    const ticket = await makeTicket();
    const [first, second] = await Promise.all([
      setStatus(agent1, ticket.id, 'RESOLVED'),
      setStatus(admin, ticket.id, 'RESOLVED'),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED)).toHaveLength(1);
  });
});

// ---------- priority and category ----------

describe('PATCH /api/tickets/:id', () => {
  it('lets the assigned agent change the priority and records it', async () => {
    const ticket = await makeTicket({ priority: TicketPriority.MEDIUM });
    const res = await updateFields(agent1, ticket.id, { priority: 'HIGH' });

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.priority).toBe('HIGH');
    expect((await rowOf(ticket.id)).priority).toBe('HIGH');

    const changes = await activitiesOf(ticket.id, ActivityType.PRIORITY_CHANGED);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ actorId: agent1.id, oldValue: 'MEDIUM', newValue: 'HIGH' });
  });

  it('changes the category and records it', async () => {
    const ticket = await makeTicket({ category: TicketCategory.OTHER });
    const res = await updateFields(agent1, ticket.id, { category: 'BILLING' });

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.category).toBe('BILLING');
    const changes = await activitiesOf(ticket.id, ActivityType.CATEGORY_CHANGED);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ oldValue: 'OTHER', newValue: 'BILLING' });
  });

  it('changes both at once and logs one entry for each', async () => {
    const ticket = await makeTicket();
    const res = await updateFields(admin, ticket.id, { priority: 'CRITICAL', category: 'TECHNICAL_ISSUE' });

    expect(res.status).toBe(200);
    expect(res.body.data.ticket).toMatchObject({ priority: 'CRITICAL', category: 'TECHNICAL_ISSUE' });
    expect(await activitiesOf(ticket.id, ActivityType.PRIORITY_CHANGED)).toHaveLength(1);
    expect(await activitiesOf(ticket.id, ActivityType.CATEGORY_CHANGED)).toHaveLength(1);
  });

  it('treats a value that already matches as a no-op', async () => {
    const ticket = await makeTicket({ priority: TicketPriority.HIGH });
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });

    const res = await updateFields(agent1, ticket.id, { priority: 'HIGH' });
    expect(res.status).toBe(200);
    expect(await activitiesOf(ticket.id, ActivityType.PRIORITY_CHANGED)).toHaveLength(0);
    expect((await rowOf(ticket.id)).updatedAt.getTime()).toBe(old.getTime());
  });

  it('bumps updatedAt when something changes', async () => {
    const ticket = await makeTicket();
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });

    await updateFields(agent1, ticket.id, { priority: 'LOW' });
    expect((await rowOf(ticket.id)).updatedAt.getTime()).toBeGreaterThan(old.getTime());
  });

  it('ignores other fields in the body', async () => {
    const ticket = await makeTicket();
    const res = await updateFields(agent1, ticket.id, {
      priority: 'HIGH',
      status: 'CLOSED',
      customerId: custB.id,
      assignedAgentId: agent2.id,
    });

    expect(res.status).toBe(200);
    const row = await rowOf(ticket.id);
    expect(row.status).toBe('IN_PROGRESS');
    expect(row.customerId).toBe(custA.id);
    expect(row.assignedAgentId).toBe(agent1.id);
  });

  it('lets an admin change an unassigned ticket', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await updateFields(admin, ticket.id, { priority: 'HIGH' });
    expect(res.status).toBe(200);
  });

  it('still allows a correction on a closed ticket', async () => {
    const ticket = await makeTicket({ status: TicketStatus.CLOSED });
    const res = await updateFields(admin, ticket.id, { category: 'BILLING' });
    expect(res.status).toBe(200);
    expect((await rowOf(ticket.id)).category).toBe('BILLING');
  });

  it('forbids the ticket owner', async () => {
    const ticket = await makeTicket();
    const res = await updateFields(custA, ticket.id, { priority: 'CRITICAL' });
    expect(res.status).toBe(403);
    expect((await rowOf(ticket.id)).priority).toBe('MEDIUM');
  });

  it('forbids an agent from changing a ticket still in the queue', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await updateFields(agent1, ticket.id, { priority: 'HIGH' });
    expect(res.status).toBe(403);
  });

  it.each(['another customer', 'another agent'] as const)('answers 404 for %s', async (who) => {
    const ticket = await makeTicket();
    const res = await updateFields(who === 'another customer' ? custB : agent2, ticket.id, {
      priority: 'HIGH',
    });
    expect(res.status).toBe(404);
  });

  it.each([
    ['an empty body', {}, 'priority'],
    ['an unknown priority', { priority: 'URGENT' }, 'priority'],
    ['an unknown category', { category: 'MAGIC' }, 'category'],
    ['a priority that is not text', { priority: 3 }, 'priority'],
  ] as Array<[string, object, string]>)('rejects %s with 400', async (_label, body, field) => {
    const ticket = await makeTicket();
    const res = await updateFields(agent1, ticket.id, body);
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty(field);
  });

  it('requires a login and a valid id', async () => {
    const ticket = await makeTicket();
    const noToken = await request(app).patch(`/api/tickets/${ticket.id}`).send({ priority: 'HIGH' });
    expect(noToken.status).toBe(401);
    expect((await updateFields(admin, 'not-a-uuid', { priority: 'HIGH' })).status).toBe(400);
    expect((await updateFields(admin, randomUUID(), { priority: 'HIGH' })).status).toBe(404);
  });
});

// ---------- assignment ----------

describe('PUT /api/tickets/:id/assignee', () => {
  it('lets an admin assign a ticket without changing its status', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await assign(admin, ticket.id, agent1.id);

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.assignedAgent).toEqual({ id: agent1.id, name: 'Agent One' });
    expect(res.body.data.ticket.status).toBe('OPEN');

    const history = await activitiesOf(ticket.id, ActivityType.ASSIGNED);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ actorId: admin.id, oldValue: null, newValue: 'Agent One' });
  });

  it('lets an admin reassign a ticket, and access moves with it', async () => {
    const ticket = await makeTicket();
    const res = await assign(admin, ticket.id, agent2.id);

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.assignedAgent).toEqual({ id: agent2.id, name: 'Agent Two' });
    expect(res.body.data.ticket.status).toBe('IN_PROGRESS');

    const history = await activitiesOf(ticket.id, ActivityType.ASSIGNED);
    expect(history[0]).toMatchObject({ oldValue: 'Agent One', newValue: 'Agent Two' });

    const formerAgent = await request(app).get(`/api/tickets/${ticket.id}`).set(as(agent1));
    expect(formerAgent.status).toBe(404);
    const newAgent = await request(app).get(`/api/tickets/${ticket.id}`).set(as(agent2));
    expect(newAgent.status).toBe(200);
  });

  it.each([TicketStatus.IN_PROGRESS, TicketStatus.WAITING_FOR_CUSTOMER])(
    'unassigning a %s ticket sends it back to OPEN and logs both events',
    async (status) => {
      const ticket = await makeTicket({ status });
      const res = await assign(admin, ticket.id, null);

      expect(res.status).toBe(200);
      expect(res.body.data.ticket.assignedAgent).toBeNull();
      expect(res.body.data.ticket.status).toBe('OPEN');

      expect(await activitiesOf(ticket.id, ActivityType.UNASSIGNED)).toHaveLength(1);
      const changes = await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ oldValue: status, newValue: 'OPEN' });
    },
  );

  it('unassigning an OPEN ticket keeps it OPEN without a status entry', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN });
    const res = await assign(admin, ticket.id, null);
    expect(res.status).toBe(200);
    expect(res.body.data.ticket.status).toBe('OPEN');
    expect(await activitiesOf(ticket.id, ActivityType.STATUS_CHANGED)).toHaveLength(0);
  });

  it('refuses to unassign a resolved ticket', async () => {
    const ticket = await makeTicket({ status: TicketStatus.RESOLVED });
    const res = await assign(admin, ticket.id, null);
    expect(res.status).toBe(409);
    expect((await rowOf(ticket.id)).assignedAgentId).toBe(agent1.id);
  });

  it('treats assigning the current agent as a no-op', async () => {
    const ticket = await makeTicket();
    const res = await assign(admin, ticket.id, agent1.id);
    expect(res.status).toBe(200);
    expect(await activitiesOf(ticket.id, ActivityType.ASSIGNED)).toHaveLength(0);
  });

  it('treats unassigning an unassigned ticket as a no-op', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await assign(admin, ticket.id, null);
    expect(res.status).toBe(200);
    expect(await activitiesOf(ticket.id, ActivityType.UNASSIGNED)).toHaveLength(0);
  });

  it('refuses to assign a closed ticket', async () => {
    const ticket = await makeTicket({ status: TicketStatus.CLOSED });
    const res = await assign(admin, ticket.id, agent2.id);
    expect(res.status).toBe(409);
    expect((await rowOf(ticket.id)).assignedAgentId).toBe(agent1.id);
  });

  it('refuses a target who is not an active agent', async () => {
    const inactiveAgent = (await createTestUser({ role: Role.AGENT, isActive: false })).user;
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });

    for (const targetId of [custB.id, admin.id, inactiveAgent.id, randomUUID()]) {
      const res = await assign(admin, ticket.id, targetId);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('The selected user is not an active support agent');
    }
    expect((await rowOf(ticket.id)).assignedAgentId).toBeNull();
  });

  it.each([
    ['a missing agentId', {}],
    ['an agentId that is not a uuid', { agentId: 'agent-one' }],
    ['an agentId that is a number', { agentId: 123 }],
  ] as Array<[string, object]>)('rejects %s with 400', async (_label, body) => {
    const ticket = await makeTicket();
    const res = await request(app)
      .put(`/api/tickets/${ticket.id}/assignee`)
      .set(as(admin))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('agentId');
  });

  it('lets an agent claim a ticket from the queue', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await assign(agent1, ticket.id, agent1.id);

    expect(res.status).toBe(200);
    expect(res.body.data.ticket.assignedAgent).toEqual({ id: agent1.id, name: 'Agent One' });
    expect(res.body.data.ticket.permissions).toEqual({
      canReply: true,
      canManage: true,
      canAddInternalNote: true,
    });

    const history = await activitiesOf(ticket.id, ActivityType.ASSIGNED);
    expect(history[0]).toMatchObject({ actorId: agent1.id, newValue: 'Agent One' });
  });

  it('forbids an agent from giving a queue ticket to another agent', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const res = await assign(agent1, ticket.id, agent2.id);
    expect(res.status).toBe(403);
    expect((await rowOf(ticket.id)).assignedAgentId).toBeNull();
  });

  it('forbids an agent from unassigning themselves', async () => {
    const ticket = await makeTicket();
    const res = await assign(agent1, ticket.id, null);
    expect(res.status).toBe(403);
    expect((await rowOf(ticket.id)).assignedAgentId).toBe(agent1.id);
  });

  it('answers 404 when an agent tries to take a ticket assigned to someone else', async () => {
    const ticket = await makeTicket();
    const res = await assign(agent2, ticket.id, agent2.id);
    expect(res.status).toBe(404);
    expect((await rowOf(ticket.id)).assignedAgentId).toBe(agent1.id);
  });

  it('refuses an agent claiming a closed ticket', async () => {
    const ticket = await makeTicket({ status: TicketStatus.CLOSED, assigned: false });
    const res = await assign(agent1, ticket.id, agent1.id);
    expect(res.status).toBe(409);
  });

  it('forbids customers from assigning, and hides other customers tickets', async () => {
    const ticket = await makeTicket();
    expect((await assign(custA, ticket.id, agent1.id)).status).toBe(403);
    expect((await assign(custB, ticket.id, agent1.id)).status).toBe(404);
  });

  it('requires a login and a valid id', async () => {
    const ticket = await makeTicket();
    const noToken = await request(app)
      .put(`/api/tickets/${ticket.id}/assignee`)
      .send({ agentId: agent1.id });
    expect(noToken.status).toBe(401);
    expect((await assign(admin, 'not-a-uuid', agent1.id)).status).toBe(400);
    expect((await assign(admin, randomUUID(), agent1.id)).status).toBe(404);
  });

  it('lets only one of two agents claim the same ticket at the same time', async () => {
    const ticket = await makeTicket({ status: TicketStatus.OPEN, assigned: false });
    const [first, second] = await Promise.all([
      assign(agent1, ticket.id, agent1.id),
      assign(agent2, ticket.id, agent2.id),
    ]);

    const statuses = [first.status, second.status];
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    const loser = statuses.find((s) => s !== 200);
    expect([404, 409]).toContain(loser);

    const winner = first.status === 200 ? agent1 : agent2;
    expect((await rowOf(ticket.id)).assignedAgentId).toBe(winner.id);
    expect(await activitiesOf(ticket.id, ActivityType.ASSIGNED)).toHaveLength(1);
  });
});