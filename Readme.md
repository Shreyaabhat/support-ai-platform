# AI-Powered Customer Support & Ticket Management System

A full-stack support platform where customers submit tickets, agents resolve them
with AI-assisted suggestions, and administrators monitor performance.

> Status: under active development.

## Tech stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, TanStack Query
- **Backend:** Node.js, Express, TypeScript, Prisma, Socket.IO
- **Database:** PostgreSQL
- **AI service:** Python, FastAPI, Google Gemini
- **Testing:** Vitest/Jest, Supertest, Pytest, Playwright
- **DevOps:** Docker, GitHub Actions

## Project structure

| Folder | Purpose |
|---|---|
| `client/` | React frontend |
| `server/` | Express REST API and Socket.IO server |
| `ai-service/` | FastAPI service that talks to the LLM |
| `e2e/` | Playwright end-to-end tests |
| `docs/` | Diagrams, API docs, screenshots |

Full documentation will be added as the project is built.