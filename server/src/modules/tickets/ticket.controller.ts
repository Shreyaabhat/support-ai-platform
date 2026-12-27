import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../utils/AppError.js';
import * as attachmentService from './attachment.service.js';
import type { Actor } from './ticket.policy.js';
import {
  attachmentFieldsSchema,
  attachmentParamSchema,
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

// ---------- attachments ----------

// Runs before Multer, so users who may not upload are rejected without us reading their files.
export async function authorizeUpload(req: Request, _res: Response, next: NextFunction) {
  const { id } = ticketIdParamSchema.parse(req.params);
  await attachmentService.assertCanUpload(actorFrom(req), id);
  next();
}

export async function uploadAttachments(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const { messageId } = attachmentFieldsSchema.parse(req.body ?? {});
  const files = (req.files ?? []) as Express.Multer.File[];
  const attachments = await attachmentService.saveAttachments(actorFrom(req), id, files, messageId);
  res.status(201).json({ status: 'success', data: { attachments } });
}

export async function listAttachments(req: Request, res: Response) {
  const { id } = ticketIdParamSchema.parse(req.params);
  const attachments = await attachmentService.listAttachments(actorFrom(req), id);
  res.status(200).json({ status: 'success', data: { attachments } });
}

export async function downloadAttachment(req: Request, res: Response, next: NextFunction) {
  const { id, attachmentId } = attachmentParamSchema.parse(req.params);
  const file = await attachmentService.getAttachmentFile(actorFrom(req), id, attachmentId);

  res.attachment(file.fileName); // forces a download with the original name
  res.setHeader('Content-Type', file.mimeType); // the type we detected, not the one the client claimed
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(file.storedName, { root: file.root }, (err) => {
    if (err && !res.headersSent) {
      res.removeHeader('Content-Disposition');
      res.removeHeader('Content-Type');
      next(AppError.notFound('The file is no longer available'));
    }
  });
}