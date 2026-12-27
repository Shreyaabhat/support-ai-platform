import { Router } from 'express';
import { Role } from '../../generated/prisma/enums.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { uploadFiles } from '../../middleware/upload.js';
import { validateBody } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import * as ticketController from './ticket.controller.js';
import {
  assignTicketSchema,
  createTicketSchema,
  messageBodySchema,
  updateStatusSchema,
  updateTicketSchema,
} from './ticket.schema.js';

export const ticketRouter = Router();

// Every ticket route requires a logged-in user.
ticketRouter.use(requireAuth);

ticketRouter.post(
  '/',
  requireRole(Role.CUSTOMER),
  validateBody(createTicketSchema),
  asyncHandler(ticketController.create),
);
ticketRouter.get('/', asyncHandler(ticketController.list));
ticketRouter.get('/:id', asyncHandler(ticketController.getById));
ticketRouter.patch('/:id', validateBody(updateTicketSchema), asyncHandler(ticketController.update));
ticketRouter.get('/:id/activity', asyncHandler(ticketController.getActivity));
ticketRouter.post(
  '/:id/messages',
  validateBody(messageBodySchema),
  asyncHandler(ticketController.addMessage),
);
ticketRouter.post(
  '/:id/notes',
  validateBody(messageBodySchema),
  asyncHandler(ticketController.addNote),
);
ticketRouter.patch(
  '/:id/status',
  validateBody(updateStatusSchema),
  asyncHandler(ticketController.updateStatus),
);
ticketRouter.put(
  '/:id/assignee',
  validateBody(assignTicketSchema),
  asyncHandler(ticketController.assign),
);

// Attachments. Authorization runs first, then Multer reads the files, then we inspect and save them.
ticketRouter.post(
  '/:id/attachments',
  asyncHandler(ticketController.authorizeUpload),
  uploadFiles,
  asyncHandler(ticketController.uploadAttachments),
);
ticketRouter.get('/:id/attachments', asyncHandler(ticketController.listAttachments));
ticketRouter.get(
  '/:id/attachments/:attachmentId/download',
  asyncHandler(ticketController.downloadAttachment),
);