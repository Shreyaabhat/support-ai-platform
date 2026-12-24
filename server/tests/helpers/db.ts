import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../../src/config/prisma.js';
import {
  Role,
  TicketCategory,
  TicketPriority,
  TicketStatus,
} from '../../src/generated/prisma/enums.js';
import { signAccessToken } from '../../src/utils/tokens.js';

// Empties every table (all of them reference User) and restarts ticket numbering.
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "User" RESTART IDENTITY CASCADE');
}

interface TestUserOptions {
  email?: string;
  name?: string;
  password?: string;
  role?: Role;
  isActive?: boolean;
}

export async function createTestUser(options: TestUserOptions = {}) {
  const password = options.password ?? 'Password123!';
  const user = await prisma.user.create({
    data: {
      email: options.email ?? `user-${randomUUID()}@example.com`,
      name: options.name ?? 'Test Person',
      // 4 rounds keeps tests fast. The hash format is the same, so login still verifies it.
      passwordHash: await bcrypt.hash(password, 4),
      role: options.role ?? Role.CUSTOMER,
      isActive: options.isActive ?? true,
    },
  });
  return { user, password };
}

interface TestTicketOptions {
  customerId: string;
  assignedAgentId?: string | null;
  subject?: string;
  description?: string;
  category?: TicketCategory;
  priority?: TicketPriority;
  status?: TicketStatus;
}

export function createTestTicket(options: TestTicketOptions) {
  return prisma.ticket.create({
    data: {
      customerId: options.customerId,
      assignedAgentId: options.assignedAgentId ?? null,
      subject: options.subject ?? 'A test ticket subject',
      description: options.description ?? 'A description that is long enough to be valid.',
      category: options.category ?? TicketCategory.OTHER,
      priority: options.priority ?? TicketPriority.MEDIUM,
      status: options.status ?? TicketStatus.OPEN,
    },
  });
}

// An Authorization header value for a user, without going through the login endpoint.
export function authHeader(user: { id: string; role: Role }): string {
  return `Bearer ${signAccessToken(user.id, user.role)}`;
}