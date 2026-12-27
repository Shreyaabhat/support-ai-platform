import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { ActivityType, Role, TicketStatus } from '../../src/generated/prisma/enums.js';
import { authHeader, createTestTicket, createTestUser, resetDatabase } from '../helpers/db.js';

const app = createApp();
const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);
const LIMIT = 5 * 1024 * 1024;

type TestUser = Awaited<ReturnType<typeof createTestUser>>['user'];
type TestTicket = Awaited<ReturnType<typeof createTestTicket>>;

interface SampleFile {
  name: string;
  content: Buffer;
  contentType?: string;
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0, 0, 0, 13]),
]);
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const txt = Buffer.from('Steps to reproduce:\n1. Open the app\n');
const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
const file = (name: string, content: Buffer): SampleFile => ({ name, content });

let custA: TestUser;
let custB: TestUser;
let agent1: TestUser;
let agent2: TestUser;
let admin: TestUser;
let ticket: TestTicket; // customer A, assigned to agent 1, IN_PROGRESS

const as = (user: TestUser) => ({ Authorization: authHeader(user) });

function upload(
  user: TestUser,
  ticketId: string,
  files: SampleFile[],
  fields: Record<string, string> = {},
) {
  let req = request(app).post(`/api/tickets/${ticketId}/attachments`).set(as(user));
  for (const [key, value] of Object.entries(fields)) {
    req = req.field(key, value);
  }
  for (const f of files) {
    req = req.attach('files', f.content, {
      filename: f.name,
      contentType: f.contentType ?? 'application/octet-stream',
    });
  }
  return req;
}

const listFiles = (user: TestUser, ticketId: string) =>
  request(app).get(`/api/tickets/${ticketId}/attachments`).set(as(user));

const download = (user: TestUser, ticketId: string, attachmentId: string) =>
  request(app).get(`/api/tickets/${ticketId}/attachments/${attachmentId}/download`).set(as(user));

const filesOnDisk = () => fs.readdir(uploadRoot).catch(() => [] as string[]);

async function expectNothingStored() {
  expect(await prisma.ticketAttachment.count()).toBe(0);
  expect(await filesOnDisk()).toEqual([]);
}

beforeEach(async () => {
  await resetDatabase();
  await fs.rm(uploadRoot, { recursive: true, force: true });

  custA = (await createTestUser({ name: 'Customer A', role: Role.CUSTOMER })).user;
  custB = (await createTestUser({ name: 'Customer B', role: Role.CUSTOMER })).user;
  agent1 = (await createTestUser({ name: 'Agent One', role: Role.AGENT })).user;
  agent2 = (await createTestUser({ name: 'Agent Two', role: Role.AGENT })).user;
  admin = (await createTestUser({ name: 'Admin Person', role: Role.ADMIN })).user;

  ticket = await createTestTicket({
    customerId: custA.id,
    assignedAgentId: agent1.id,
    status: TicketStatus.IN_PROGRESS,
  });
});

afterAll(async () => {
  await fs.rm(uploadRoot, { recursive: true, force: true });
  await prisma.$disconnect();
});

// ---------- upload ----------

describe('POST /api/tickets/:id/attachments', () => {
  it('lets the owner upload a file and stores it under a random name', async () => {
    const res = await upload(custA, ticket.id, [file('screenshot.png', png)]);

    expect(res.status).toBe(201);
    const [attachment] = res.body.data.attachments;
    expect(attachment).toMatchObject({
      fileName: 'screenshot.png',
      mimeType: 'image/png',
      sizeBytes: png.length,
      messageId: null,
      uploadedBy: { id: custA.id, name: 'Customer A', role: 'CUSTOMER' },
    });
    expect(attachment).not.toHaveProperty('storedName');

    const row = await prisma.ticketAttachment.findUniqueOrThrow({ where: { id: attachment.id } });
    expect(row.storedName).toMatch(/^[0-9a-f-]{36}\.png$/);
    const onDisk = await fs.readFile(path.join(uploadRoot, row.storedName));
    expect(onDisk.equals(png)).toBe(true);

    const history = await prisma.ticketActivity.findMany({
      where: { ticketId: ticket.id, type: ActivityType.ATTACHMENT_ADDED },
    });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ actorId: custA.id, newValue: 'screenshot.png' });
  });

  it('accepts several files in one request and keeps their order', async () => {
    const res = await upload(custA, ticket.id, [
      file('a.png', png),
      file('b.pdf', pdf),
      file('c.txt', txt),
    ]);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments.map((a: { fileName: string }) => a.fileName)).toEqual([
      'a.png',
      'b.pdf',
      'c.txt',
    ]);
    expect(await filesOnDisk()).toHaveLength(3);
    expect(
      await prisma.ticketActivity.count({
        where: { ticketId: ticket.id, type: ActivityType.ATTACHMENT_ADDED },
      }),
    ).toBe(3);
  });

  it('bumps the ticket updatedAt', async () => {
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { updatedAt: old } });

    await upload(custA, ticket.id, [file('a.txt', txt)]);
    const after = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(old.getTime());
  });

  it('ignores the content type the client claims', async () => {
    const res = await upload(custA, ticket.id, [
      { name: 'photo.png', content: png, contentType: 'text/plain' },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments[0].mimeType).toBe('image/png');
  });

  it('keeps accented letters in file names', async () => {
    const res = await upload(custA, ticket.id, [file('r\u00e9sum\u00e9.pdf', pdf)]);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments[0].fileName).toBe('r\u00e9sum\u00e9.pdf');
  });

  it('can link a file to one of the uploaders own messages', async () => {
    const message = await prisma.ticketMessage.create({
      data: { ticketId: ticket.id, authorId: custA.id, body: 'See the attached screenshot' },
    });
    const res = await upload(custA, ticket.id, [file('shot.png', png)], { messageId: message.id });
    expect(res.status).toBe(201);
    expect(res.body.data.attachments[0].messageId).toBe(message.id);
  });

  it('rejects a messageId that belongs to someone else, another ticket, or is not a uuid', async () => {
    const agentMessage = await prisma.ticketMessage.create({
      data: { ticketId: ticket.id, authorId: agent1.id, body: 'Agent message' },
    });
    const otherTicket = await createTestTicket({ customerId: custA.id });
    const otherTicketMessage = await prisma.ticketMessage.create({
      data: { ticketId: otherTicket.id, authorId: custA.id, body: 'On another ticket' },
    });

    for (const messageId of [agentMessage.id, otherTicketMessage.id, randomUUID()]) {
      const res = await upload(custA, ticket.id, [file('a.txt', txt)], { messageId });
      expect(res.status).toBe(400);
    }

    const badId = await upload(custA, ticket.id, [file('a.txt', txt)], { messageId: 'nope' });
    expect(badId.status).toBe(400);
    expect(badId.body.errors).toHaveProperty('messageId');

    await expectNothingStored();
  });

  it.each(['agent', 'admin'] as const)('lets the %s upload to the ticket', async (who) => {
    const res = await upload(who === 'agent' ? agent1 : admin, ticket.id, [file('log.txt', txt)]);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments[0].uploadedBy.role).toBe(who === 'agent' ? 'AGENT' : 'ADMIN');
  });

  const badFiles: Array<[string, SampleFile, RegExp]> = [
    ['an executable', file('tool.exe', exe), /not an allowed file type/],
    ['an executable renamed to .png', file('photo.png', exe), /not an allowed file type/],
    ['a PDF named .png', file('notes.png', pdf), /does not match its file extension/],
    ['a PNG named .pdf', file('photo.pdf', png), /does not match its file extension/],
    [
      'an SVG image',
      file('logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
      /does not match its file extension/,
    ],
    [
      'an HTML page',
      file('page.html', Buffer.from('<html><body>hi</body></html>')),
      /does not match its file extension/,
    ],
    ['a file with no extension', file('README', txt), /does not match its file extension/],
    ['an empty file', file('empty.txt', Buffer.alloc(0)), /empty|No files were uploaded/],
  ];

  it.each(badFiles)('rejects %s with 400 and stores nothing', async (_label, sample, message) => {
    const res = await upload(custA, ticket.id, [sample]);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(message);
    await expectNothingStored();
  });

  it('rejects the whole upload when one file among several is bad', async () => {
    const res = await upload(custA, ticket.id, [file('good.png', png), file('bad.exe', exe)]);
    expect(res.status).toBe(400);
    await expectNothingStored();
  });

  it('rejects a file over 5 MB with 413 and stores nothing', async () => {
    const res = await upload(custA, ticket.id, [file('big.txt', Buffer.alloc(LIMIT + 1, 'a'))]);
    expect(res.status).toBe(413);
    expect(res.body.message).toContain('5 MB');
    await expectNothingStored();
  });

  it('accepts a file just under 5 MB', async () => {
    const size = LIMIT - 1024;
    const res = await upload(custA, ticket.id, [file('large.txt', Buffer.alloc(size, 'a'))]);
    expect(res.status).toBe(201);
    expect(res.body.data.attachments[0].sizeBytes).toBe(size);
  });

  it('rejects more than 5 files in one request', async () => {
    const files = [1, 2, 3, 4, 5, 6].map((n) => file(`f${n}.txt`, txt));
    const res = await upload(custA, ticket.id, files);
    expect(res.status).toBe(400);
    await expectNothingStored();
  });

  it('enforces the limit of 20 attachments per ticket', async () => {
    await prisma.ticketAttachment.createMany({
      data: Array.from({ length: 19 }, (_unused, i) => ({
        ticketId: ticket.id,
        uploadedById: custA.id,
        fileName: `old-${i}.txt`,
        storedName: `old-${i}.txt`,
        mimeType: 'text/plain',
        sizeBytes: 1,
      })),
    });

    const tooMany = await upload(custA, ticket.id, [file('a.txt', txt), file('b.txt', txt)]);
    expect(tooMany.status).toBe(409);

    const last = await upload(custA, ticket.id, [file('c.txt', txt)]);
    expect(last.status).toBe(201);
  });

  it('rejects a request with no files', async () => {
    const json = await request(app)
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(as(custA))
      .send({});
    expect(json.status).toBe(400);
    expect(json.body.message).toBe('No files were uploaded');

    const fieldOnly = await request(app)
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(as(custA))
      .field('messageId', randomUUID());
    expect(fieldOnly.status).toBe(400);
  });

  it('rejects files sent in the wrong form field', async () => {
    const res = await request(app)
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(as(custA))
      .attach('photos', png, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    await expectNothingStored();
  });

  it.each(['another customer', 'another agent'] as const)(
    'answers 404 for %s and stores nothing',
    async (who) => {
      const res = await upload(who === 'another customer' ? custB : agent2, ticket.id, [
        file('a.txt', txt),
      ]);
      expect(res.status).toBe(404);
      await expectNothingStored();
    },
  );

  it('forbids an agent from uploading to a queue ticket they have not claimed', async () => {
    const queued = await createTestTicket({ customerId: custA.id, status: TicketStatus.OPEN });
    const res = await upload(agent1, queued.id, [file('a.txt', txt)]);
    expect(res.status).toBe(403);
    await expectNothingStored();
  });

  it.each(['owner', 'agent', 'admin'] as const)(
    'answers 409 when the %s uploads to a closed ticket',
    async (who) => {
      const closed = await createTestTicket({
        customerId: custA.id,
        assignedAgentId: agent1.id,
        status: TicketStatus.CLOSED,
      });
      const user = who === 'owner' ? custA : who === 'agent' ? agent1 : admin;
      const res = await upload(user, closed.id, [file('late.txt', txt)]);
      expect(res.status).toBe(409);
      await expectNothingStored();
    },
  );

  it('requires a login, and a valid, existing ticket id', async () => {
    const noToken = await request(app)
      .post(`/api/tickets/${ticket.id}/attachments`)
      .attach('files', txt, { filename: 'a.txt', contentType: 'text/plain' });
    expect(noToken.status).toBe(401);

    expect((await upload(admin, 'not-a-uuid', [file('a.txt', txt)])).status).toBe(400);
    expect((await upload(admin, randomUUID(), [file('a.txt', txt)])).status).toBe(404);
  });
});

// ---------- list and download ----------

describe('listing and downloading attachments', () => {
  let pngId: string;
  let pdfId: string;

  beforeEach(async () => {
    const res = await upload(custA, ticket.id, [file('screenshot.png', png), file('notes.pdf', pdf)]);
    expect(res.status).toBe(201);
    [pngId, pdfId] = res.body.data.attachments.map((a: { id: string }) => a.id);
  });

  it('lists metadata, oldest first, without storage details', async () => {
    const res = await listFiles(custA, ticket.id);
    expect(res.status).toBe(200);
    expect(res.body.data.attachments.map((a: { fileName: string }) => a.fileName)).toEqual([
      'screenshot.png',
      'notes.pdf',
    ]);
    expect(JSON.stringify(res.body)).not.toContain('storedName');
  });

  it.each(['agent', 'admin'] as const)('lets the %s list the files', async (who) => {
    const res = await listFiles(who === 'agent' ? agent1 : admin, ticket.id);
    expect(res.status).toBe(200);
    expect(res.body.data.attachments).toHaveLength(2);
  });

  it('answers 404 to users who may not see the ticket, and 401 without a token', async () => {
    expect((await listFiles(custB, ticket.id)).status).toBe(404);
    expect((await listFiles(agent2, ticket.id)).status).toBe(404);
    expect((await request(app).get(`/api/tickets/${ticket.id}/attachments`)).status).toBe(401);
  });

  it('downloads the exact bytes that were uploaded', async () => {
    const res = await download(custA, ticket.id, pngId).responseType('blob');
    expect(res.status).toBe(200);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect((res.body as Buffer).equals(png)).toBe(true);
    expect(res.headers['content-type']).toBe('image/png');
  });

  it('serves the detected type for a PDF', async () => {
    const res = await download(custA, ticket.id, pdfId).responseType('blob');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect((res.body as Buffer).equals(pdf)).toBe(true);
  });

  it('forces a download and tells browsers not to guess the type', async () => {
    const res = await download(custA, ticket.id, pngId).responseType('blob');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['content-disposition']).toContain('screenshot.png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it.each(['assigned agent', 'admin'] as const)('lets the %s download', async (who) => {
    const res = await download(who === 'admin' ? admin : agent1, ticket.id, pngId);
    expect(res.status).toBe(200);
  });

  it('lets any agent open files on a ticket that is still in the queue', async () => {
    const queued = await createTestTicket({ customerId: custA.id, status: TicketStatus.OPEN });
    const uploaded = await upload(custA, queued.id, [file('queued.txt', txt)]);
    const id = uploaded.body.data.attachments[0].id;
    expect((await download(agent2, queued.id, id)).status).toBe(200);
  });

  it('answers 404 for another customer or another agent', async () => {
    expect((await download(custB, ticket.id, pngId)).status).toBe(404);
    expect((await download(agent2, ticket.id, pngId)).status).toBe(404);
  });

  it('does not serve an attachment through a different ticket', async () => {
    const other = await createTestTicket({ customerId: custA.id });
    expect((await download(custA, other.id, pngId)).status).toBe(404);
  });

  it('answers 404 for an unknown attachment and 400 for malformed ids', async () => {
    expect((await download(custA, ticket.id, randomUUID())).status).toBe(404);
    expect((await download(custA, ticket.id, 'not-a-uuid')).status).toBe(400);
    expect((await download(custA, 'not-a-uuid', pngId)).status).toBe(400);
  });

  it('requires a login', async () => {
    const res = await request(app).get(
      `/api/tickets/${ticket.id}/attachments/${pngId}/download`,
    );
    expect(res.status).toBe(401);
  });

  it('answers 404 when the file has disappeared from disk', async () => {
    const row = await prisma.ticketAttachment.findUniqueOrThrow({ where: { id: pngId } });
    await fs.rm(path.join(uploadRoot, row.storedName));
    const res = await download(custA, ticket.id, pngId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('The file is no longer available');
  });

  it('still allows downloads after the ticket is closed', async () => {
    await prisma.ticket.update({ where: { id: ticket.id }, data: { status: TicketStatus.CLOSED } });
    const res = await download(custA, ticket.id, pngId);
    expect(res.status).toBe(200);
  });
});