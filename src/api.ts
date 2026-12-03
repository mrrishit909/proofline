// Fetch wrapper, a small data hook and shared types. Types come from the Worker so the two cannot drift.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Member } from "../worker/rules";
export type { Workspace, Snapshot, Job, ProposalRow } from "../worker/domain";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method, credentials: "same-origin", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, "offline", "The server could not be reached. Check your connection and try again."); }
  const data = await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? `Request failed (${res.status}).`);
  return data as T;
}

export type Loaded<T> = { data: T | null; error: ApiError | null; loading: boolean; reload: () => Promise<void> };

// path null means "do not load". A reload keeps the previous data on screen while it runs.
export function useApi<T>(path: string | null): Loaded<T> {
  const [st, setSt] = useState<{ path: string | null; data: T | null; error: ApiError | null; loading: boolean }>({ path, data: null, error: null, loading: !!path });
  const want = useRef(path);
  want.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const data = await api<T>(path);
      if (want.current === path) setSt({ path, data, error: null, loading: false });
    } catch (e) {
      if (want.current === path) setSt((s) => ({ ...s, path, error: e as ApiError, loading: false }));
    }
  }, [path]);
  useEffect(() => {
    setSt((s) => (s.path === path ? s : { path, data: null, error: null, loading: !!path }));
    void reload();
  }, [path, reload]);
  const fresh = st.path === path;
  return { data: fresh ? st.data : null, error: fresh ? st.error : null, loading: fresh ? st.loading : !!path, reload };
}

export function useMedia(q: string): boolean {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const l = matchMedia(q); const f = () => setM(l.matches); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]);
  return m;
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""));

export type SessionInfo = { workspace: { id: string; kind: "demo" | "pilot"; name: string; expires_at: string | null }; member: Member; analysis_mode: "recorded" | "live"; live: { available: boolean; reason: string | null; message: string | null }; live_model: string; recorded_label: string; time_zone: string; today: string };
