import { createContext, useCallback, useContext, useMemo } from "react";

// Drafts are local to a profile. Only restore answer indexes against the same
// deployed question data and UI version. Historical grades live in progress.
export const McqDraftProfile = createContext(null);
const version = import.meta.url;

export function useMcqCheckpoint(scope) {
  const profile = useContext(McqDraftProfile);
  const key = profile && scope ? `mcq-session-v1:${profile}:${scope}` : null;
  const saved = useMemo(() => {
    if (!key) return null;
    try {
      const row = JSON.parse(localStorage.getItem(key));
      return row?.version === version ? row.data : null;
    } catch { return null; }
  }, [key]);
  const write = useCallback(data => {
    if (!key) return;
    try {
      if (data) localStorage.setItem(key, JSON.stringify({ version, data }));
      else localStorage.removeItem(key);
    } catch { /* The active session remains usable when storage is unavailable. */ }
  }, [key]);
  return [saved, write];
}
