import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { getApiErrorMessage } from '../api/errors';
import type { ApiSuccess } from '../types/api';

interface TicketPage {
  pagination: { totalItems: number };
}

async function fetchTicketCount(): Promise<number> {
  const response = await api.get<ApiSuccess<TicketPage>>('/api/tickets', {
    params: { pageSize: 1 },
  });
  return response.data.data.pagination.totalItems;
}

export default function TicketCountCard({ label }: { label: string }) {
  const query = useQuery({ queryKey: ['tickets', 'count'], queryFn: fetchTicketCount });

  return (
    <div className="max-w-xs rounded-xl border border-slate-200 bg-white p-5">
      <p className="text-sm text-slate-500">{label}</p>
      {query.isPending ? (
        <p className="mt-1 text-sm text-slate-400">Loading...</p>
      ) : query.isError ? (
        <p className="mt-1 text-sm text-red-600">{getApiErrorMessage(query.error)}</p>
      ) : (
        <p className="mt-1 text-3xl font-semibold text-slate-900">{query.data}</p>
      )}
      <button
        type="button"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
        className="mt-3 text-sm font-medium text-slate-600 underline-offset-2 hover:underline disabled:opacity-50"
      >
        {query.isFetching ? 'Refreshing...' : 'Refresh'}
      </button>
    </div>
  );
}