import { useCallback, useRef, useState } from 'react';

export type AsyncActionStatus = 'idle' | 'pending' | 'success' | 'error';

export interface AsyncAction {
  status: AsyncActionStatus;
  message: string;
  run(action: () => Promise<void>): Promise<boolean>;
  reset(): void;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useAsyncAction(successMessage: string): AsyncAction {
  const running = useRef(false);
  const [state, setState] = useState<{
    status: AsyncActionStatus;
    message: string;
  }>({ status: 'idle', message: '' });

  const run = useCallback(async (
    action: () => Promise<void>,
  ): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setState({ status: 'pending', message: '' });
    try {
      await action();
      setState({ status: 'success', message: successMessage });
      return true;
    } catch (reason) {
      setState({ status: 'error', message: errorMessage(reason) });
      return false;
    } finally {
      running.current = false;
    }
  }, [successMessage]);

  const reset = useCallback(() => {
    if (!running.current) setState({ status: 'idle', message: '' });
  }, []);

  return { ...state, run, reset };
}
