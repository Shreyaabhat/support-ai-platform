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