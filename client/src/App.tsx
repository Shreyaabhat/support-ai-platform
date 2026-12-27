import { useEffect, useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000';

type ApiState =
  | { kind: 'loading' }
  | { kind: 'ok'; service: string; uptimeSeconds: number }
  | { kind: 'error'; message: string };

export default function App() {
  const [api, setApi] = useState<ApiState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_URL}/health`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`The API answered with HTTP ${res.status}`);
        return res.json() as Promise<{ service: string; uptimeSeconds: number }>;
      })
      .then((body) =>
        setApi({ kind: 'ok', service: body.service, uptimeSeconds: body.uptimeSeconds }),
      )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setApi({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unknown error',
        });
      });

    return () => controller.abort();
  }, []);

  const dot =
    api.kind === 'ok' ? 'bg-emerald-500' : api.kind === 'error' ? 'bg-red-500' : 'bg-amber-400';
  const label =
    api.kind === 'ok'
      ? `API connected (${api.service}, up ${api.uptimeSeconds}s)`
      : api.kind === 'error'
        ? `Cannot reach the API: ${api.message}`
        : 'Checking the API...';

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Support Desk</h1>
        <p className="mt-1 text-sm text-slate-500">Frontend setup check</p>
        <div className="mt-6 flex items-center gap-3 rounded-lg bg-slate-50 px-4 py-3 text-sm">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
          <span className="text-slate-700">{label}</span>
        </div>
      </div>
    </main>
  );
}