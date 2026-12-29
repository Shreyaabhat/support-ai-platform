import TicketCountCard from '../components/TicketCountCard';

function PlaceholderPage({
  title,
  note,
  countLabel,
}: {
  title: string;
  note: string;
  countLabel: string;
}) {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
      <p className="mt-1 text-sm text-slate-500">{note}</p>
      <div className="mt-6">
        <TicketCountCard label={countLabel} />
      </div>
    </div>
  );
}

export function CustomerHome() {
  return (
    <PlaceholderPage
      title="Customer dashboard"
      note="The real dashboard arrives in Phase 7."
      countLabel="Tickets you have submitted"
    />
  );
}

export function AgentHome() {
  return (
    <PlaceholderPage
      title="Agent dashboard"
      note="The real dashboard arrives in Phase 8."
      countLabel="Tickets in your queue or assigned to you"
    />
  );
}

export function AdminHome() {
  return (
    <PlaceholderPage
      title="Administrator dashboard"
      note="The real dashboard arrives in Phase 11."
      countLabel="All tickets"
    />
  );
}