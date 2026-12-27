import { z } from 'zod';
import { TicketCategory, TicketPriority, TicketStatus } from '../../generated/prisma/enums.js';

function enumOf<T extends string>(values: Record<string, T>) {
  return z.enum(Object.values(values) as [T, ...T[]]);
}

const categoryEnum = enumOf(TicketCategory);
const priorityEnum = enumOf(TicketPriority);
const statusEnum = enumOf(TicketStatus);

export const createTicketSchema = z.object({
  subject: z.string().trim().min(5, 'Subject must be at least 5 characters').max(150),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(5000),
  category: categoryEnum.default(TicketCategory.OTHER),
});

export const listTicketsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  category: categoryEnum.optional(),
  assigned: z.enum(['me', 'unassigned']).optional(),
  agentId: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['newest', 'oldest', 'recently_updated', 'priority']).default('newest'),
});

export const ticketIdParamSchema = z.object({
  id: z.string().uuid('Invalid ticket id'),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
export const messageBodySchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(5000, 'Message must be at most 5000 characters'),
});

export type MessageInput = z.infer<typeof messageBodySchema>;
export const updateTicketSchema = z
  .object({
    priority: priorityEnum.optional(),
    category: categoryEnum.optional(),
  })
  .refine((value) => value.priority !== undefined || value.category !== undefined, {
    message: 'Provide a priority or a category to change',
    path: ['priority'],
  });

export const updateStatusSchema = z.object({
  status: statusEnum,
});

// The key must be present. null means "remove the assigned agent".
export const assignTicketSchema = z.object({
  agentId: z.string().uuid('Invalid agent id').nullable(),
});

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
export type StatusInput = z.infer<typeof updateStatusSchema>;
export type AssignInput = z.infer<typeof assignTicketSchema>;
export const attachmentParamSchema = z.object({
  id: z.string().uuid('Invalid ticket id'),
  attachmentId: z.string().uuid('Invalid attachment id'),
});

// Text fields that may accompany an upload. The files themselves are handled by Multer.
export const attachmentFieldsSchema = z.object({
  messageId: z.string().uuid('Invalid message id').optional(),
});