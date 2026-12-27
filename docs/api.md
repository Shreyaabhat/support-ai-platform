# API reference

Base URL in development: `http://localhost:5000`

## Conventions

- Requests and responses are JSON, except file uploads (`multipart/form-data`) and downloads.
- Success: `{ "status": "success", "data": { ... } }`
- Error: `{ "status": "error", "message": "..." }`. Validation errors (400) also include `"errors": { "<field>": ["<problem>"] }`.
- Protected routes need the header `Authorization: Bearer <access token>`.
- IDs are UUIDs. Timestamps are ISO 8601 strings in UTC.

| Status | Meaning |
|---|---|
| 200 | OK |
| 201 | Created |
| 204 | Success, no body |
| 400 | Invalid input |
| 401 | Not logged in, or the token is missing, invalid or expired |
| 403 | Logged in but not allowed to do this |
| 404 | Not found, or not visible to you |
| 409 | Conflicts with the current state (closed ticket, disallowed status move, changed by someone else, duplicate email) |
| 413 | Request or file too large |
| 500 | Unexpected server error |

## Authentication flow

- Login and registration return a short-lived **access token** (15 minutes) in the response body. The client keeps it in memory and sends it as a Bearer token.
- They also set a **refresh token** as an `httpOnly` cookie named `refresh_token`, sent only to `/api/auth/*`.
- When a request returns 401, the client calls `POST /api/auth/refresh` once, then retries. Each refresh rotates the token. Reusing an old refresh token ends all of that user's sessions.
- Roles: `CUSTOMER`, `AGENT`, `ADMIN`. Public registration always creates a customer.

## Health

| Method and path | Auth | Response |
|---|---|---|
| `GET /health` | none | 200 `{ status, service, uptimeSeconds, timestamp }` |

## Auth endpoints

| Method and path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/auth/register` | `name` (2-100), `email`, `password` (8-72, a letter and a number) | 201 `{ user, accessToken }` and refresh cookie | 400, 409 |
| `POST /api/auth/login` | `email`, `password` | 200 `{ user, accessToken }` and refresh cookie | 400, 401 |
| `POST /api/auth/refresh` | none (cookie) | 200 `{ user, accessToken }` and new cookie | 401 |
| `POST /api/auth/logout` | none (cookie) | 204 | none |
| `GET /api/auth/me` | none | 200 `{ user }` | 401 |

## Ticket endpoints

All require a Bearer token. Who may do what is defined in [ticket-rules.md](ticket-rules.md).

| Method and path | Who | Body or query | Success | Errors |
|---|---|---|---|---|
| `POST /api/tickets` | Customer | `subject` (5-150), `description` (10-5000), `category` (optional) | 201 `{ ticket }` | 400, 401, 403 |
| `GET /api/tickets` | All, scoped by role | See list parameters | 200 `{ items, pagination }` | 400, 401 |
| `GET /api/tickets/:id` | Anyone who can view it | none | 200 `{ ticket }` | 400, 401, 404 |
| `PATCH /api/tickets/:id` | Assigned agent, admin | `priority` and/or `category` | 200 `{ ticket }` | 400, 401, 403, 404, 409 |
| `PATCH /api/tickets/:id/status` | Assigned agent, admin | `status` | 200 `{ ticket }` | 400, 401, 403, 404, 409 |
| `PUT /api/tickets/:id/assignee` | Admin: anyone. Agent: claim only | `agentId` (uuid, or `null` to unassign) | 200 `{ ticket }` | 400, 401, 403, 404, 409 |
| `GET /api/tickets/:id/activity` | Anyone who can view it | none | 200 `{ activity }` | 400, 401, 404 |
| `POST /api/tickets/:id/messages` | Owner, assigned agent, admin | `body` (1-5000) | 201 `{ message, ticket }` | 400, 401, 403, 404, 409 |
| `POST /api/tickets/:id/notes` | Assigned agent, admin | `body` (1-5000) | 201 `{ note }` | 400, 401, 403, 404 |
| `POST /api/tickets/:id/attachments` | Same as messages | Form field `files` (up to 5), optional `messageId` | 201 `{ attachments }` | 400, 401, 403, 404, 409, 413 |
| `GET /api/tickets/:id/attachments` | Anyone who can view it | none | 200 `{ attachments }` | 400, 401, 404 |
| `GET /api/tickets/:id/attachments/:attachmentId/download` | Anyone who can view it | none | 200 file | 400, 401, 404 |

### List parameters

| Parameter | Values | Default |
|---|---|---|
| `page` | 1 or more | 1 |
| `pageSize` | 1 to 50 | 10 |
| `status` | a ticket status | none |
| `priority` | a priority | none |
| `category` | a category | none |
| `assigned` | `me` or `unassigned` | none |
| `agentId` | uuid | none |
| `search` | text (matches subject, description, or ticket number such as `42` or `#42`) | none |
| `sort` | `newest`, `oldest`, `recently_updated`, `priority` | `newest` |

Omit a filter instead of sending it empty. The response has `items` and `pagination: { page, pageSize, totalItems, totalPages }`.

### Response shapes

**List item:** `id`, `ticketNumber`, `subject`, `category`, `priority`, `status`, `createdAt`, `updatedAt`, `customer { id, name }`, `assignedAgent { id, name } | null`, `messageCount`.

**Ticket detail** adds: `description`, `resolvedAt`, `closedAt`, `customer.email`, `messages[]` (`id`, `body`, `createdAt`, `author { id, name, role }`), `allowedTransitions[]` (the statuses the user may move to next), and `permissions { canReply, canManage, canAddInternalNote }`. Use `permissions` to decide which buttons to show.

**Staff only** (agents and admins who may view the ticket): `internalNotes[]` and `ai { suggestedCategory, suggestedPriority, sentiment, summary, analyzedAt }`. Customers never receive these fields.

**Activity item:** `id`, `type`, `oldValue`, `newValue`, `createdAt`, `actor { id, name, role }`. Customers do not see `NOTE_ADDED` entries.

**Attachment:** `id`, `fileName`, `mimeType`, `sizeBytes`, `messageId`, `createdAt`, `uploadedBy { id, name, role }`.

## Enumerations

| Name | Values |
|---|---|
| Category | `TECHNICAL_ISSUE`, `BILLING`, `ACCOUNT_ACCESS`, `PRODUCT_INQUIRY`, `FEATURE_REQUEST`, `OTHER` |
| Priority | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` |
| Status | `OPEN`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `RESOLVED`, `CLOSED` |
| Activity type | `TICKET_CREATED`, `STATUS_CHANGED`, `PRIORITY_CHANGED`, `CATEGORY_CHANGED`, `ASSIGNED`, `UNASSIGNED`, `MESSAGE_ADDED`, `NOTE_ADDED`, `ATTACHMENT_ADDED` |

## Planned

User and agent management, the AI endpoints, analytics, notifications and the real-time (Socket.IO) events are added in later phases and will be documented here.