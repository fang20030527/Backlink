import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { UiOverviewSnapshot } from '../api';

interface OverviewPollingState {
  snapshot: UiOverviewSnapshot | null;
  error: string;
  refresh(): Promise<boolean>;
}

export function useOverviewPolling(
  load: () => Promise<UiOverviewSnapshot>,
): OverviewPollingState {
  const [snapshot, setSnapshot] = useState<UiOverviewSnapshot | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const inFlight = useRef<Promise<boolean> | null>(null);

  const refresh = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const requestGeneration = generation.current;
    const request = load()
      .then((value) => {
        if (requestGeneration !== generation.current) return false;
        setSnapshot(value);
        setError('');
        return true;
      })
      .catch((reason: unknown) => {
        if (requestGeneration === generation.current) {
          setError(
            reason instanceof Error ? reason.message : '无法读取扩展状态',
          );
        }
        return false;
      })
      .finally(() => {
        if (inFlight.current === request) inFlight.current = null;
      });
    inFlight.current = request;
    return request;
  }, [load]);

  useEffect(() => {
    let stopped = false;
    let polling = false;
    let timer: number | undefined;

    const schedule = () => {
      if (stopped || document.hidden) return;
      timer = window.setTimeout(() => void poll(), 2_000);
    };
    const poll = async () => {
      if (stopped || polling || document.hidden) return;
      polling = true;
      await refresh();
      polling = false;
      schedule();
    };
    const handleVisibility = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      if (!document.hidden) void poll();
    };

    void poll();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stopped = true;
      generation.current += 1;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refresh]);

  return { snapshot, error, refresh };
}
