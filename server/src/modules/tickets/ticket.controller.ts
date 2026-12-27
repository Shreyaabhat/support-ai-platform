import type { Request, Response } from 'express';
import { AppError } from '../../utils/AppError.js';
import type { Actor } from './ticket.policy.js';
import {
  listTicketsQuerySchema,
  ticketIdParamSchema,
  type AssignInput,
  type CreateTicketInput,
  type MessageInput,
  type StatusInput,
  type UpdateTicketInput,
} from './ticket.schema.js';
import * as ticketService from './ticket.service.js';

function actorFrom(req: Request): Actor {
  if (!req.user) {
    throw AppError.unauthorized();
  }
  return { id: req.user.id, role: req.user.role };
}

export async function create(req: Request, res: Response) {
  // req.body was validated and cleaned by validateBody.
  const ticket = await ticketService.createTicket(actorFrom(req), req.body as CreateTicketInput);
  res.status(201).json({ status: 'success', data: { ticket } });
}

export async function list(req: Request, res: Response) {
  // A ZodError thrown here becomes a 400 through the central error handler.
  const query = listTicketsQuerySchema.parse(req.query);
  const data = await ticketService.listTickets(actorFrom(req), query);
  res.status(200).json({ status: 'success', data });
}

export async function getById(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const ticket = await ticketService.getTicketDetail(actorFrom(req), id);
  res.status(200).json({ status: 'success', data: { ticket } });
}

export async function getActivity(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const activity = await ticketService.getTicketActivity(actorFrom(req), id);
  res.status(200).json({ status: 'success', data: { activity } });
}

export async function addMessage(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const data = await ticketService.addMessage(actorFrom(req), id, req.body as MessageInput);
  res.status(201).json({ status: 'success', data });
}

export async function addNote(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const note = await ticketService.addInternalNote(actorFrom(req), id, req.body as MessageInput);
  res.status(201).json({ status: 'success', data: { note } });
}

export async function update(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const ticket = await ticketService.updateTicketFields(
    actorFrom(req),
    id,
    req.body as UpdateTicketInput,
  );
  res.status(200).json({ status: 'success', data: { ticket } });
}

export async function updateStatus(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const ticket = await ticketService.updateTicketStatus(
    actorFrom(req),
    id,
    req.body as StatusInput,
  );
  res.status(200).json({ status: 'success', data: { ticket } });
}

export async function assign(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const ticket = await ticketService.assignTicket(actorFrom(req), id, req.body as AssignInput);
  res.status(200).json({ status: 'success', data: { ticket } });
}