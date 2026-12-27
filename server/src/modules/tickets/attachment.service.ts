import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { ActivityType, TicketStatus } from '../../generated/prisma/enums.js';
import { AppError } from '../../utils/AppError.js';
import { detectFileType, fixFileNameEncoding, sanitizeFileName } from '../../utils/fileType.js';
import { canReply, type Actor, type TicketScope } from './ticket.policy.js';
import { loadVisibleScope } from './ticket.service.js';

export const MAX_ATTACHMENTS_PER_TICKET = 20;

const uploadRoot = () => path.resolve(process.cwd(), env.UPLOAD_DIR);

// The stored name and disk path are never exposed to clients.
const attachmentSelect = {
  id: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  messageId: true,
  createdAt: true,
  uploadedBy: { select: { id: true, name: true, role: true } },
} satisfies Prisma.TicketAttachmentSelect;

type AttachmentView = Prisma.TicketAttachmentGetPayload<{ select: typeof attachmentSelect }>;

// Whoever may reply to a ticket may attach files to it.
function assertCanAttach(actor: Actor, scope: TicketScope) {
  if (canReply(actor, scope)) return;
  if (scope.status === TicketStatus.CLOSED) {
    throw AppError.conflict('This ticket is closed and cannot receive new files');
  }
  throw AppError.forbidden('You cannot add files to this ticket');
}

// Runs before the upload is read, so unauthorized users never make us buffer their files.
export async function assertCanUpload(actor: Actor, ticketId: string): Promise<void> {
  const scope = await loadVisibleScope(actor, ticketId);
  assertCanAttach(actor, scope);
}

export async function saveAttachments(
  actor: Actor,
  ticketId: string,
  files: Express.Multer.File[],
  messageId?: string,
): Promise<AttachmentView[]> {
  if (files.length === 0) {
    throw AppError.badRequest('No files were uploaded');
  }

  // Authorization is checked again here, because the state may have changed since the early check.
  const scope = await loadVisibleScope(actor, ticketId);
  assertCanAttach(actor, scope);

  if (messageId) {
    const message = await prisma.ticketMessage.findFirst({
      where: { id: messageId, ticketId, authorId: actor.id },
      select: { id: true },
    });
    if (!message) {
      throw AppError.badRequest('The message does not exist on this ticket or is not yours');
    }
  }

  const existing = await prisma.ticketAttachment.count({ where: { ticketId } });
  if (existing + files.length > MAX_ATTACHMENTS_PER_TICKET) {
    throw AppError.conflict(`A ticket can have at most ${MAX_ATTACHMENTS_PER_TICKET} attachments`);
  }

  // Inspect every file before writing any of them, so one bad file rejects the whole upload.
  const prepared = files.map((file) => {
    const displayName = sanitizeFileName(fixFileNameEncoding(file.originalname));
    if (file.buffer.length === 0) {
      throw AppError.badRequest(`"${displayName}" is empty`);
    }
    const detected = detectFileType(file.buffer);
    if (!detected) {
      throw AppError.badRequest(
        `"${displayName}" is not an allowed file type. Allowed types: PNG, JPG, PDF and plain text (.txt, .log)`,
      );
    }
    const extension = path.extname(displayName).toLowerCase();
    if (!detected.allowedExtensions.includes(extension)) {
      throw AppError.badRequest(`"${displayName}" does not match its file extension`);
    }
    return {
      displayName,
      detected,
      buffer: file.buffer,
      // A random name chosen by us. Nothing the user sent becomes part of the path.
      storedName: `${randomUUID()}.${detected.extension}`,
    };
  });

  const root = uploadRoot();
  await fs.mkdir(root, { recursive: true });
  const written: string[] = [];

  try {
    for (const item of prepared) {
      const target = path.join(root, item.storedName);
      await fs.writeFile(target, item.buffer, { flag: 'wx' }); // 'wx' never overwrites
      written.push(target);
    }

    const now = new Date();
    const created = await prisma.$transaction(async (tx) => {
      // Doubles as a last check that the ticket was not closed in the meantime.
      const touched = await tx.ticket.updateMany({
        where: { id: ticketId, status: { not: TicketStatus.CLOSED } },
        data: { updatedAt: now },
      });
      if (touched.count !== 1) {
        throw AppError.conflict('This ticket is closed and cannot receive new files');
      }

      const rows: AttachmentView[] = [];
      for (const [index, item] of prepared.entries()) {
        const createdAt = new Date(now.getTime() + index); // keeps the order stable
        rows.push(
          await tx.ticketAttachment.create({
            data: {
              ticketId,
              messageId: messageId ?? null,
              uploadedById: actor.id,
              fileName: item.displayName,
              storedName: item.storedName,
              mimeType: item.detected.mime,
              sizeBytes: item.buffer.length,
              createdAt,
            },
            select: attachmentSelect,
          }),
        );
        await tx.ticketActivity.create({
          data: {
            ticketId,
            actorId: actor.id,
            type: ActivityType.ATTACHMENT_ADDED,
            newValue: item.displayName,
            createdAt,
          },
        });
      }
      return rows;
    });

    logger.info({ ticketId, userId: actor.id, count: created.length }, 'Attachments added');
    return created;
  } catch (err) {
    // If anything failed after files reached the disk, remove them so nothing is orphaned.
    await Promise.all(written.map((target) => fs.rm(target, { force: true })));
    throw err;
  }
}

export async function listAttachments(actor: Actor, ticketId: string): Promise<AttachmentView[]> {
  await loadVisibleScope(actor, ticketId);
  return prisma.ticketAttachment.findMany({
    where: { ticketId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: attachmentSelect,
  });
}

export async function getAttachmentFile(actor: Actor, ticketId: string, attachmentId: string) {
  await loadVisibleScope(actor, ticketId);

  // Matching on the ticket id too means an attachment cannot be fetched through another ticket.
  const attachment = await prisma.ticketAttachment.findFirst({
    where: { id: attachmentId, ticketId },
    select: { fileName: true, mimeType: true, storedName: true },
  });
  if (!attachment) {
    throw AppError.notFound('Attachment not found');
  }

  const root = uploadRoot();
  const storedName = path.basename(attachment.storedName); // defence in depth
  try {
    await fs.access(path.join(root, storedName));
  } catch {
    throw AppError.notFound('The file is no longer available');
  }

  return { root, storedName, fileName: attachment.fileName, mimeType: attachment.mimeType };
}