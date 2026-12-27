# Ticket rules

## Permissions

| Action | Customer | Agent | Admin |
|---|---|---|---|
| View a ticket | Own tickets only | Assigned to them, plus unassigned (the queue) | All |
| Reply | Own tickets, unless closed | Assigned to them, unless closed | Any, unless closed |
| Change status, priority or category | Never | Assigned to them only | Any |
| Internal notes (read) | Never | Assigned to them, or unassigned | Any |
| Internal notes (add) | Never | Assigned to them | Any |
| Assign | Never | Claim an unassigned ticket for themselves | Assign, reassign or unassign |

A user who may not see a ticket gets 404, never 403, so the API does not confirm the ticket exists.

## Status transitions

| From | Allowed next statuses |
|---|---|
| OPEN | IN_PROGRESS, WAITING_FOR_CUSTOMER, RESOLVED, CLOSED |
| IN_PROGRESS | WAITING_FOR_CUSTOMER, RESOLVED, CLOSED |
| WAITING_FOR_CUSTOMER | IN_PROGRESS, RESOLVED, CLOSED |
| RESOLVED | OPEN, IN_PROGRESS, CLOSED |
| CLOSED | none |

- IN_PROGRESS, WAITING_FOR_CUSTOMER and RESOLVED need an assigned agent. CLOSED does not.
- RESOLVED sets `resolvedAt`, CLOSED sets `closedAt`, and reopening clears both. Closing without resolving leaves `resolvedAt` empty.
- A customer reply to a WAITING_FOR_CUSTOMER or RESOLVED ticket reopens it (IN_PROGRESS if assigned, otherwise OPEN).


## Messages and internal notes

- Replying to a closed ticket returns 409. Replying to a ticket you can see but may not reply to returns 403.
- A reply updates the ticket's `updatedAt`. An internal note does not, because customers can see `updatedAt`.
- Only a customer reply can change the status (see above). Agent and admin replies never do.
- Every reply, note and automatic reopening is written to the ticket history.

## Managing a ticket

- Status, priority and category can be changed by the assigned agent or an admin. Status changes follow the transition table and return 409 when the move is not allowed or the ticket changed in the meantime.
- Priority and category can still be corrected on a closed ticket, so reports stay accurate. Status can never leave CLOSED.
- Sending a priority or category the ticket already has changes nothing and writes no history.
- Assigning: admins can assign, reassign or unassign. An agent can only claim an unassigned ticket for themselves. Closed tickets cannot be assigned (409). The target must be an active agent (400 otherwise).
- Unassigning an IN_PROGRESS or WAITING_FOR_CUSTOMER ticket moves it back to OPEN. A RESOLVED ticket must be reopened first (409).
- Every change is saved to the ticket history in the same transaction as the change itself.

## Attachments

- Allowed: PNG, JPG, PDF and plain text (`.txt`, `.log`). Maximum 5 MB per file, 5 files per request, 20 per ticket.
- The file's real content is inspected. The extension must match the detected type, and the client's claimed type is ignored. SVG and HTML are rejected.
- Whoever can reply to a ticket can upload to it (409 on closed tickets). Anyone who can view the ticket can list and download its files.
- Everything uploaded is visible to the customer, including files uploaded by agents.
- Files are stored under random names outside any public folder and are only served through the download endpoint, as a forced download.
