import { Role, TicketStatus } from '../../generated/prisma/enums.js';

export interface Actor {
  id: string;
  role: Role;
}

// Only the fields the rules need, so these functions work without a database.
export interface TicketScope {
  customerId: string;
  assignedAgentId: string | null;
  status: TicketStatus;
}

const isOwner = (actor: Actor, ticket: TicketScope) =>
  actor.role === Role.CUSTOMER && ticket.customerId === actor.id;

const isAssignee = (actor: Actor, ticket: TicketScope) =>
  actor.role === Role.AGENT && ticket.assignedAgentId === actor.id;

const isStaff = (actor: Actor) => actor.role === Role.AGENT || actor.role === Role.ADMIN;

export function canViewTicket(actor: Actor, ticket: TicketScope): boolean {
  if (actor.role === Role.ADMIN) return true;
  if (actor.role === Role.AGENT) {
    return ticket.assignedAgentId === null || ticket.assignedAgentId === actor.id;
  }
  // Anything that is not a known staff role falls through to "owner only", which fails closed.
  return isOwner(actor, ticket);
}

// Changing status, priority or category.
export function canManageTicket(actor: Actor, ticket: TicketScope): boolean {
  return actor.role === Role.ADMIN || isAssignee(actor, ticket);
}

export function canViewInternalNotes(actor: Actor, ticket: TicketScope): boolean {
  return isStaff(actor) && canViewTicket(actor, ticket);
}

export function canAddInternalNote(actor: Actor, ticket: TicketScope): boolean {
  return canManageTicket(actor, ticket);
}

export function canReply(actor: Actor, ticket: TicketScope): boolean {
  if (ticket.status === TicketStatus.CLOSED) return false;
  return actor.role === Role.ADMIN || isAssignee(actor, ticket) || isOwner(actor, ticket);
}

// targetAgentId is the agent receiving the ticket, or null to remove the assignment.
// The service separately checks that the target is a real, active agent.
export function canAssign(
  actor: Actor,
  ticket: TicketScope,
  targetAgentId: string | null,
): boolean {
  if (ticket.status === TicketStatus.CLOSED) return false;
  if (actor.role === Role.ADMIN) return true;
  if (actor.role === Role.AGENT) {
    // An agent can only claim an unassigned ticket for themselves.
    return targetAgentId === actor.id && ticket.assignedAgentId === null;
  }
  return false;
}