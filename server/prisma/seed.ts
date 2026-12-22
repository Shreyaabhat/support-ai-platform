import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/prisma.js';
import { env } from '../src/config/env.js';
import {
  ActivityType,
  NotificationType,
  Role,
  TicketCategory,
  TicketPriority,
  TicketStatus,
} from '../src/generated/prisma/enums.js';

// Development-only demo password. The script refuses to run in production.
const DEMO_PASSWORD = 'Password123!';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Reply = { from: 'customer' | 'agent'; text: string };

type TicketSpec = {
  subject: string;
  description: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  customer: number; // index into customers
  agent?: number; // index into agents
  daysAgo: number;
  replies?: Reply[];
  note?: string;
};

type ActivitySeed = {
  actorId: string;
  type: ActivityType;
  oldValue?: string;
  newValue?: string;
  createdAt: Date;
};

const c = (text: string): Reply => ({ from: 'customer', text });
const a = (text: string): Reply => ({ from: 'agent', text });

const agentNames = ['Arjun Mehta', 'Sara Thomas', 'Kabir Nair'];
const customerNames = [
  'Ananya Iyer',
  'Rohan Gupta',
  'Meera Krishnan',
  'Vikram Shah',
  'Neha Kulkarni',
  'Daniel Fernandes',
  'Isha Verma',
  'Rahul Desai',
];

const tickets: TicketSpec[] = [
  {
    subject: 'Cannot log in after password reset',
    description:
      'I reset my password yesterday but the login page still says my credentials are invalid. I have tried three different browsers.',
    category: TicketCategory.ACCOUNT_ACCESS,
    priority: TicketPriority.HIGH,
    status: TicketStatus.RESOLVED,
    customer: 0,
    agent: 0,
    daysAgo: 21,
    replies: [
      a('Sorry about that. Reset links expire after 30 minutes, and an older link may have been used. I have cleared your pending reset requests, so please request a fresh link and use only the newest email.'),
      c('That worked, I am logged in now. Thank you!'),
      a('Glad to hear it. I am marking this as resolved. Reach out if anything else comes up.'),
    ],
  },
  {
    subject: 'Charged twice for monthly subscription',
    description:
      'My card was charged twice on the 1st of this month for the same subscription. Please refund the extra payment.',
    category: TicketCategory.BILLING,
    priority: TicketPriority.HIGH,
    status: TicketStatus.RESOLVED,
    customer: 1,
    agent: 1,
    daysAgo: 18,
    replies: [
      a('I can see the duplicate charge and I am sorry for the trouble. I have started a refund for the extra payment.'),
      c('Thanks. How long will it take to show up?'),
      a('Refunds usually reach the card within 5 to 7 business days. I am marking this resolved, but reply here if it has not arrived by then.'),
    ],
    note: 'Confirmed duplicate charge in the payment gateway dashboard. Refund initiated.',
  },
  {
    subject: 'Dashboard charts are not loading',
    description:
      'The charts on my dashboard stay blank and show a spinner forever. Other pages load normally. I am using Chrome on Windows.',
    category: TicketCategory.TECHNICAL_ISSUE,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.IN_PROGRESS,
    customer: 2,
    agent: 0,
    daysAgo: 6,
    replies: [
      a('Thanks for the details. Could you open the browser console (F12) and tell me if any red errors appear when the dashboard loads?'),
      c('There is a red error saying a network request failed with status 500.'),
      a('That helps. I have passed this to our engineers and will update you here as soon as I hear back.'),
    ],
  },
  {
    subject: 'Dark mode for the web app',
    description:
      'Working late at night, the bright interface is hard on the eyes. Could you add a dark theme?',
    category: TicketCategory.FEATURE_REQUEST,
    priority: TicketPriority.LOW,
    status: TicketStatus.OPEN,
    customer: 3,
    daysAgo: 2,
  },
  {
    subject: 'Does the Pro plan include API access?',
    description:
      'I am evaluating the Pro plan and need to know if API access is included, and whether there are rate limits.',
    category: TicketCategory.PRODUCT_INQUIRY,
    priority: TicketPriority.LOW,
    status: TicketStatus.CLOSED,
    customer: 4,
    agent: 2,
    daysAgo: 25,
    replies: [
      a('Yes, API access is part of the Pro plan. Rate limits depend on the plan, and the details are listed in the developer documentation.'),
      c('Great, that answers my question. Thanks!'),
    ],
  },
  {
    subject: 'App crashes when uploading a large file',
    description:
      'Every time I upload a file over 50 MB the app freezes and then closes. It started after the last update and is blocking my team from submitting reports.',
    category: TicketCategory.TECHNICAL_ISSUE,
    priority: TicketPriority.CRITICAL,
    status: TicketStatus.IN_PROGRESS,
    customer: 5,
    agent: 1,
    daysAgo: 1,
    replies: [
      a('I am sorry, I understand this is blocking your team. I can reproduce the problem with large files and I have escalated it as urgent.'),
      c('Is there a workaround in the meantime?'),
      a('For now, splitting the file into parts under 50 MB should work. I will keep this ticket updated on the permanent fix.'),
    ],
    note: 'Reproduced with files over 50 MB. Likely an upload timeout. Escalated to the backend team.',
  },
  {
    subject: 'Need an invoice with GST details',
    description:
      'Our accounts team needs the last three invoices to include our GST number and company address. Can you reissue them?',
    category: TicketCategory.BILLING,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.WAITING_FOR_CUSTOMER,
    customer: 6,
    agent: 2,
    daysAgo: 5,
    replies: [
      a('Happy to help. Please send your GST number and the registered company address exactly as they should appear on the invoice.'),
    ],
  },
  {
    subject: 'Two-factor code never arrives',
    description:
      'I enabled two-factor authentication and now no SMS code arrives, so I cannot sign in. My phone number has not changed.',
    category: TicketCategory.ACCOUNT_ACCESS,
    priority: TicketPriority.HIGH,
    status: TicketStatus.OPEN,
    customer: 7,
    daysAgo: 0,
  },
  {
    subject: 'Export tickets to CSV',
    description:
      'It would help to export my ticket history as a CSV file for our monthly review.',
    category: TicketCategory.FEATURE_REQUEST,
    priority: TicketPriority.LOW,
    status: TicketStatus.CLOSED,
    customer: 0,
    agent: 1,
    daysAgo: 14,
    replies: [
      a('Thanks for the suggestion. I have logged it with our product team. Because it is a feature request, I am closing this ticket, and you will be notified if it ships.'),
    ],
  },
  {
    subject: 'Email notifications are delayed',
    description:
      'Notification emails arrive 30 to 40 minutes after the event. They used to be instant.',
    category: TicketCategory.TECHNICAL_ISSUE,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.RESOLVED,
    customer: 1,
    agent: 0,
    daysAgo: 12,
    replies: [
      a('Thanks for reporting this. We found a backlog in our email queue and have cleared it.'),
      c('I just received a test notification and it came instantly. Thank you.'),
    ],
  },
  {
    subject: 'Refund request for annual plan',
    description:
      'I purchased the annual plan by mistake yesterday and would like a refund. I have not used the product.',
    category: TicketCategory.BILLING,
    priority: TicketPriority.HIGH,
    status: TicketStatus.OPEN,
    customer: 2,
    daysAgo: 3,
  },
  {
    subject: 'How do I add team members?',
    description:
      'I upgraded to a team plan, but I cannot find where to invite my colleagues.',
    category: TicketCategory.PRODUCT_INQUIRY,
    priority: TicketPriority.LOW,
    status: TicketStatus.RESOLVED,
    customer: 3,
    agent: 2,
    daysAgo: 9,
    replies: [
      a('Open Settings, then Team, and choose Invite member. Each person will receive an email invitation.'),
      c('Found it. Thanks for the quick help!'),
    ],
  },
  {
    subject: 'Account locked after failed login attempts',
    description:
      'My account says it is locked and I cannot sign in. I have a client presentation in two hours.',
    category: TicketCategory.ACCOUNT_ACCESS,
    priority: TicketPriority.CRITICAL,
    status: TicketStatus.RESOLVED,
    customer: 4,
    agent: 0,
    daysAgo: 4,
    replies: [
      a('I have unlocked your account right now. Please sign in and let me know if it works.'),
      c('I am in. Thank you for the fast help.'),
      a('Great. For safety, please change your password after signing in. Marking this as resolved.'),
    ],
    note: 'Lockout was triggered by a script retrying with an old password. Customer advised to rotate credentials.',
  },
  {
    subject: 'Wrong currency shown on invoice',
    description: 'My invoice shows USD but I selected INR when I signed up.',
    category: TicketCategory.BILLING,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.IN_PROGRESS,
    customer: 5,
    agent: 2,
    daysAgo: 7,
    replies: [
      a('Thanks for flagging this. I am checking with our billing team whether the invoice can be reissued in INR.'),
    ],
  },
  {
    subject: 'Layout breaks on tablet screens',
    description:
      'On my iPad the sidebar overlaps the main content and I cannot tap some of the buttons.',
    category: TicketCategory.TECHNICAL_ISSUE,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.OPEN,
    customer: 6,
    daysAgo: 1,
  },
  {
    subject: 'Slack integration',
    description:
      'Can you add a Slack integration so new tickets are posted to a channel?',
    category: TicketCategory.FEATURE_REQUEST,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.OPEN,
    customer: 7,
    daysAgo: 10,
  },
  {
    subject: 'Where can I find my usage report?',
    description:
      'I need last month\u2019s usage report for my records but cannot find it in the app.',
    category: TicketCategory.PRODUCT_INQUIRY,
    priority: TicketPriority.LOW,
    status: TicketStatus.CLOSED,
    customer: 0,
    agent: 1,
    daysAgo: 27,
    replies: [
      a('Usage reports are under the Reports section in your account menu. I have also emailed you last month\u2019s report.'),
      c('Received it, thank you.'),
    ],
  },
  {
    subject: 'Cannot change my registered email address',
    description:
      'I changed jobs and need to move my account to a new email address, but the field is read-only.',
    category: TicketCategory.ACCOUNT_ACCESS,
    priority: TicketPriority.MEDIUM,
    status: TicketStatus.WAITING_FOR_CUSTOMER,
    customer: 1,
    agent: 0,
    daysAgo: 8,
    replies: [
      a('For security, we need to verify ownership first. Please reply from your current registered email and confirm the new address you would like to use.'),
    ],
  },
  {
    subject: 'Payment failed but money was debited',
    description:
      'My payment showed as failed, yet the amount was deducted from my bank account. Please check urgently.',
    category: TicketCategory.BILLING,
    priority: TicketPriority.CRITICAL,
    status: TicketStatus.IN_PROGRESS,
    customer: 2,
    agent: 1,
    daysAgo: 0,
    replies: [
      a('I am sorry for the stress. I can see a pending transaction on our side and I am confirming it with the payment provider now.'),
    ],
    note: 'Gateway shows the payment as pending. Waiting for bank confirmation before refunding.',
  },
  {
    subject: 'Feedback about onboarding',
    description:
      'The onboarding steps were clear overall, but the setup checklist was hard to find after I closed it.',
    category: TicketCategory.OTHER,
    priority: TicketPriority.LOW,
    status: TicketStatus.RESOLVED,
    customer: 3,
    agent: 2,
    daysAgo: 16,
    replies: [
      a('Thank you for the feedback. I have shared it with our product team. You can reopen the checklist from the Help menu.'),
      c('Perfect, thanks.'),
    ],
  },
  {
    subject: 'API returns 500 errors intermittently',
    description:
      'About one in ten of our API calls to the tickets endpoint fail with a 500 error. It started three days ago.',
    category: TicketCategory.TECHNICAL_ISSUE,
    priority: TicketPriority.HIGH,
    status: TicketStatus.RESOLVED,
    customer: 4,
    agent: 1,
    daysAgo: 20,
    replies: [
      a('Thanks for the report. I found the cause and applied a fix. Could you retry and confirm?'),
      c('No failures in the last two hours. Looks fixed.'),
    ],
    note: 'Root cause was a database connection pool limit. Pool size increased.',
  },
  {
    subject: 'Downgrade plan mid-cycle',
    description:
      'I want to move from Pro to Basic now rather than at renewal. How does billing work if I do?',
    category: TicketCategory.BILLING,
    priority: TicketPriority.LOW,
    status: TicketStatus.CLOSED,
    customer: 5,
    agent: 2,
    daysAgo: 23,
    replies: [
      a('You can downgrade any time. The change takes effect at your next renewal, and you keep Pro features until then.'),
      c('Understood, I will wait for the renewal. Thanks.'),
    ],
  },
];

async function main() {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed: NODE_ENV is production.');
  }

  console.log('Clearing existing data...');
  // TRUNCATE ... CASCADE empties every table that references User, and
  // RESTART IDENTITY resets ticket numbers back to 1.
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "User" RESTART IDENTITY CASCADE');

  // Hash once and reuse: bcrypt is deliberately slow.
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const makeUser = (email: string, name: string, role: Role) =>
    prisma.user.create({ data: { email, name, passwordHash, role } });

  console.log('Creating users...');
  const admin = await makeUser('admin@example.com', 'Priya Raman', Role.ADMIN);
  const agents = await Promise.all(
    agentNames.map((name, i) => makeUser(`agent${i + 1}@example.com`, name, Role.AGENT)),
  );
  const customers = await Promise.all(
    customerNames.map((name, i) =>
      makeUser(`customer${i + 1}@example.com`, name, Role.CUSTOMER),
    ),
  );

  console.log('Creating tickets...');
  const now = Date.now();
  const notifications: {
    userId: string;
    ticketId: string;
    type: NotificationType;
    title: string;
    isRead: boolean;
    createdAt: Date;
  }[] = [];

  for (const [i, t] of tickets.entries()) {
    const customer = customers[t.customer];
    const agent = t.agent !== undefined ? agents[t.agent] : undefined;
    const replies = agent ? (t.replies ?? []) : [];

    const createdAt = new Date(now - t.daysAgo * DAY - i * 47 * MINUTE);
    const at = (offsetMinutes: number) =>
      new Date(createdAt.getTime() + offsetMinutes * MINUTE);

    const lastReplyAt = at(replies.length * 90);
    const isDone =
      t.status === TicketStatus.RESOLVED || t.status === TicketStatus.CLOSED;
    const resolvedAt = isDone
      ? new Date(lastReplyAt.getTime() + (2 + ((i * 3) % 30)) * HOUR)
      : null;
    const closedAt =
      t.status === TicketStatus.CLOSED && resolvedAt
        ? new Date(resolvedAt.getTime() + DAY)
        : null;
    const updatedAt = closedAt ?? resolvedAt ?? lastReplyAt;

    const activities: ActivitySeed[] = [
      {
        actorId: customer.id,
        type: ActivityType.TICKET_CREATED,
        newValue: t.subject,
        createdAt,
      },
    ];
    if (agent) {
      activities.push({
        actorId: admin.id,
        type: ActivityType.ASSIGNED,
        newValue: agent.name,
        createdAt: at(10),
      });
    }
    if (t.status !== TicketStatus.OPEN) {
      activities.push({
        actorId: agent ? agent.id : admin.id,
        type: ActivityType.STATUS_CHANGED,
        oldValue: TicketStatus.OPEN,
        newValue: t.status,
        createdAt: resolvedAt ?? lastReplyAt,
      });
    }
    if (agent && t.note) {
      activities.push({
        actorId: agent.id,
        type: ActivityType.NOTE_ADDED,
        createdAt: at(60),
      });
    }

    const ticket = await prisma.ticket.create({
      data: {
        subject: t.subject,
        description: t.description,
        category: t.category,
        priority: t.priority,
        status: t.status,
        customerId: customer.id,
        assignedAgentId: agent ? agent.id : null,
        resolvedAt,
        closedAt,
        createdAt,
        updatedAt,
        messages: {
          create: replies.map((r, j) => ({
            authorId: r.from === 'customer' ? customer.id : agent!.id,
            body: r.text,
            createdAt: at((j + 1) * 90),
          })),
        },
        internalNotes:
          agent && t.note
            ? { create: [{ authorId: agent.id, body: t.note, createdAt: at(60) }] }
            : undefined,
        activities: { create: activities },
      },
    });

    if (agent && !isDone) {
      notifications.push({
        userId: agent.id,
        ticketId: ticket.id,
        type: NotificationType.TICKET_ASSIGNED,
        title: `Ticket #${ticket.ticketNumber} was assigned to you: ${t.subject}`,
        isRead: t.daysAgo > 3,
        createdAt: at(10),
      });
    }
    if (t.status === TicketStatus.RESOLVED && t.daysAgo <= 5) {
      notifications.push({
        userId: customer.id,
        ticketId: ticket.id,
        type: NotificationType.STATUS_CHANGED,
        title: `Your ticket #${ticket.ticketNumber} was marked as resolved`,
        isRead: false,
        createdAt: resolvedAt ?? lastReplyAt,
      });
    }
  }

  await prisma.notification.createMany({ data: notifications });

  const [userCount, ticketCount, messageCount, noteCount, activityCount, notificationCount] =
    await Promise.all([
      prisma.user.count(),
      prisma.ticket.count(),
      prisma.ticketMessage.count(),
      prisma.internalNote.count(),
      prisma.ticketActivity.count(),
      prisma.notification.count(),
    ]);

  console.log('\nSeed complete:');
  console.log(`  users:         ${userCount}`);
  console.log(`  tickets:       ${ticketCount}`);
  console.log(`  messages:      ${messageCount}`);
  console.log(`  internal notes:${noteCount}`);
  console.log(`  activities:    ${activityCount}`);
  console.log(`  notifications: ${notificationCount}`);
  console.log('\nDemo logins (password for all: ' + DEMO_PASSWORD + ')');
  console.log('  admin@example.com');
  console.log('  agent1@example.com ... agent3@example.com');
  console.log('  customer1@example.com ... customer8@example.com');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());