import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ActivityType, Role, TicketStatus } from '../../generated/prisma/enums.js';
import { AppError } from '../../utils/AppError.js';
import {canAddInternalNote,canManageTicket,canReply,canViewInternalNotes,canViewTicket,type Actor,} from './ticket.policy.js';
import type { CreateTicketInput, ListTicketsQuery, MessageInput } from './ticket.schema.js';
import {getAllowedTransitions,statusAfterCustomerReply,statusTimestamps,} from './ticket.transitions.js';
// ---------- what each response contains ----------
// ---------- replies and internal notes ----------

const messageSelect = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, name: true, role: true } },
} satisfies Prisma.TicketMessageSelect;

export async function addMessage(actor: Actor, ticketId: string, input: MessageInput) {
  const scope = await loadVisibleScope(actor, ticketId);

  if (!canReply(actor, scope)) {
    if (scope.status === TicketStatus.CLOSED) {
      throw AppError.conflict('This ticket is closed and cannot receive new messages');
    }
    throw AppError.forbidden('You cannot reply to this ticket');
  }

  const now = new Date();
  const statusAt = new Date(now.getTime() + 1); // keeps the history in a stable order
  // Only a customer reply can reopen a ticket. Agents change status deliberately.
  const wantedStatus =
    actor.role === Role.CUSTOMER
      ? statusAfterCustomerReply(scope.status, scope.assignedAgentId !== null)
      : scope.status;

  const result = await prisma.$transaction(async (tx) => {
    const message = await tx.ticketMessage.create({
      data: { ticketId, authorId: actor.id, body: input.body, createdAt: now },
      select: messageSelect,
    });
    await tx.ticketActivity.create({
      data: { ticketId, actorId: actor.id, type: ActivityType.MESSAGE_ADDED, createdAt: now },
    });

    let statusChanged = false;
    if (wantedStatus !== scope.status) {
      // "status: scope.status" means we only reopen if nobody changed the status since we read it.
      const updated = await tx.ticket.updateMany({
        where: { id: ticketId, status: scope.status },
        data: { status: wantedStatus, ...statusTimestamps(wantedStatus, now), updatedAt: now },
      });
      if (updated.count === 1) {
        statusChanged = true;
        await tx.ticketActivity.create({
          data: {
            ticketId,
            actorId: actor.id,
            type: ActivityType.STATUS_CHANGED,
            oldValue: scope.status,
            newValue: wantedStatus,
            createdAt: statusAt,
          },
        });
      }
    }
    if (!statusChanged) {
      await tx.ticket.update({ where: { id: ticketId }, data: { updatedAt: now } });
    }

    const ticket = await tx.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      select: { id: true, status: true, updatedAt: true },
    });
    return { message, ticket };
  });

  logger.info({ ticketId, userId: actor.id }, 'Message added');
  return result;
}

export async function addInternalNote(actor: Actor, ticketId: string, input: MessageInput) {
  const scope = await loadVisibleScope(actor, ticketId);

  if (!canAddInternalNote(actor, scope)) {
    throw AppError.forbidden('You cannot add internal notes to this ticket');
  }

  // Notes deliberately do not touch the ticket's updatedAt, which customers can see.
  const note = await prisma.$transaction(async (tx) => {
    const created = await tx.internalNote.create({
      data: { ticketId, authorId: actor.id, body: input.body },
      select: {
        id: true,
        body: true,
        createdAt: true,
        author: { select: { id: true, name: true } },
      },
    });
    await tx.ticketActivity.create({
      data: { ticketId, actorId: actor.id, type: ActivityType.NOTE_ADDED },
    });
    return created;
  });

  logger.info({ ticketId, userId: actor.id }, 'Internal note added');
  return note;
}
const listSelect = {
  id: true,
  ticketNumber: true,
  subject: true,
  category: true,
  priority: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true } },
  assignedAgent: { select: { id: true, name: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.TicketSelect;

const createdSelect = { ...listSelect, description: true } satisfies Prisma.TicketSelect;

const detailSelect = {
  id: true,
  ticketNumber: true,
  subject: true,
  description: true,
  category: true,
  priority: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  closedAt: true,
  customer: { select: { id: true, name: true, email: true } },
  assignedAgent: { select: { id: true, name: true } },
  messages: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true, role: true } },
    },
  },
  // AI suggestions: only ever returned to staff (see getTicketDetail).
  aiSuggestedCategory: true,
  aiSuggestedPriority: true,
  sentiment: true,
  aiSummary: true,
  aiAnalyzedAt: true,
} satisfies Prisma.TicketSelect;

type ListRow = Prisma.TicketGetPayload<{ select: typeof listSelect }>;

function toListItem<T extends ListRow>(row: T) {
  const { _count, ...rest } = row;
  return { ...rest, messageCount: _count.messages };
}

// ---------- visibility ----------

// The database-side twin of canViewTicket(). Every list query includes it, and an
// integration test checks that both agree for every role.
export function visibilityWhere(actor: Actor): Prisma.TicketWhereInput {
  switch (actor.role) {
    case Role.ADMIN:
      return {};
    case Role.AGENT:
      return { OR: [{ assignedAgentId: null }, { assignedAgentId: actor.id }] };
    case Role.CUSTOMER:
      return { customerId: actor.id };
    default:
      return { id: { in: [] } }; // unknown role: matches nothing
  }
}

async function loadVisibleScope(actor: Actor, id: string) {
  const scope = await prisma.ticket.findUnique({
    where: { id },
    select: { id: true, customerId: true, assignedAgentId: true, status: true },
  });
  // Missing and "not yours" look identical, so ticket ids can't be probed.
  if (!scope || !canViewTicket(actor, scope)) {
    throw AppError.notFound('Ticket not found');
  }
  return scope;
}

// ---------- create ----------

export async function createTicket(actor: Actor, input: CreateTicketInput) {
  const row = await prisma.ticket.create({
    data: {
      subject: input.subject,
      description: input.description,
      category: input.category,
      customerId: actor.id,
      activities: {
        create: { actorId: actor.id, type: ActivityType.TICKET_CREATED, newValue: input.subject },
      },
    },
    select: createdSelect,
  });
  logger.info({ ticketId: row.id, userId: actor.id }, 'Ticket created');
  return toListItem(row);
}

// ---------- list ----------

const ORDER_BY: Record<ListTicketsQuery['sort'], Prisma.TicketOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { ticketNumber: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { ticketNumber: 'asc' }],
  recently_updated: [{ updatedAt: 'desc' }, { ticketNumber: 'desc' }],
  // PostgreSQL sorts enums in declaration order: LOW, MEDIUM, HIGH, CRITICAL.
  priority: [{ priority: 'desc' }, { createdAt: 'desc' }, { ticketNumber: 'desc' }],
};

function buildListWhere(actor: Actor, q: ListTicketsQuery): Prisma.TicketWhereInput {
  // The visibility rule comes first and is combined with AND, so no filter can widen it.
  const conditions: Prisma.TicketWhereInput[] = [visibilityWhere(actor)];

  if (q.status) conditions.push({ status: q.status });
  if (q.priority) conditions.push({ priority: q.priority });
  if (q.category) conditions.push({ category: q.category });
  if (q.assigned === 'me') conditions.push({ assignedAgentId: actor.id });
  if (q.assigned === 'unassigned') conditions.push({ assignedAgentId: null });
  if (q.agentId) conditions.push({ assignedAgentId: q.agentId });

  if (q.search) {
    const matches: Prisma.TicketWhereInput[] = [
      { subject: { contains: q.search, mode: 'insensitive' } },
      { description: { contains: q.search, mode: 'insensitive' } },
    ];
    // "42" or "#42" also finds ticket number 42.
    const numberMatch = /^#?(\d{1,9})$/.exec(q.search);
    if (numberMatch) matches.push({ ticketNumber: Number(numberMatch[1]) });
    conditions.push({ OR: matches });
  }

  return { AND: conditions };
}

export async function listTickets(actor: Actor, query: ListTicketsQuery) {
  const where = buildListWhere(actor, query);

  const [rows, totalItems] = await Promise.all([
    prisma.ticket.findMany({
      where,
      orderBy: ORDER_BY[query.sort],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: listSelect,
    }),
    prisma.ticket.count({ where }),
  ]);

  return {
    items: rows.map(toListItem),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / query.pageSize),
    },
  };
}

// ---------- detail ----------

export async function getTicketDetail(actor: Actor, id: string) {
  const scope = await loadVisibleScope(actor, id);
  const staffView = canViewInternalNotes(actor, scope);

  const [ticket, notes] = await Promise.all([
    prisma.ticket.findUniqueOrThrow({ where: { id }, select: detailSelect }),
    // Notes are only read from the database when the actor may see them.
    staffView
      ? prisma.internalNote.findMany({
          where: { ticketId: id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            body: true,
            createdAt: true,
            author: { select: { id: true, name: true } },
          },
        })
      : Promise.resolve(null),
  ]);

  const {
    aiSuggestedCategory,
    aiSuggestedPriority,
    sentiment,
    aiSummary,
    aiAnalyzedAt,
    ...publicFields
  } = ticket;

  const canManage = canManageTicket(actor, scope);

  return {
    ...publicFields,
    allowedTransitions: canManage ? [...getAllowedTransitions(ticket.status)] : [],
    permissions: {
      canReply: canReply(actor, scope),
      canManage,
      canAddInternalNote: canAddInternalNote(actor, scope),
    },
    ...(notes
      ? {
          internalNotes: notes,
          // AI output is advice for staff. It is labelled as such and never shown to customers.
          ai: {
            suggestedCategory: aiSuggestedCategory,
            suggestedPriority: aiSuggestedPriority,
            sentiment,
            summary: aiSummary,
            analyzedAt: aiAnalyzedAt,
          },
        }
      : {}),
  };
}

// ---------- history ----------

export async function getTicketActivity(actor: Actor, id: string) {
  const scope = await loadVisibleScope(actor, id);
  const staffView = canViewInternalNotes(actor, scope);

  return prisma.ticketActivity.findMany({
    where: {
      ticketId: id,
      // Customers must not learn that internal notes exist.
      ...(staffView ? {} : { type: { not: ActivityType.NOTE_ADDED } }),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      type: true,
      oldValue: true,
      newValue: true,
      createdAt: true,
      actor: { select: { id: true, name: true, role: true } },
    },
  });
}