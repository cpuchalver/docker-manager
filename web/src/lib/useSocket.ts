import { useEffect, useRef, useState } from 'react';
import { wsUrl } from './api';

export type SocketState = 'connecting' | 'open' | 'closed' | 'error';

/**
 * Opens a WebSocket to an API path while `enabled`, calling onMessage with parsed JSON.
 * Reconnects with backoff when the connection drops unexpectedly.
 */
export function useSocket<T>(path: string | null, onMessage: (msg: T) => void, enabled = true) {
  const [state, setState] = useState<SocketState>('connecting');
  const [error, setError] = useState<string | null>(null);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (!path || !enabled) {
      setState('closed');
      return;
    }
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let fatal = false;

    const connect = () => {
      setState('connecting');
      ws = new WebSocket(wsUrl(path));
      ws.onopen = () => {
        retry = 0;
        setError(null);
        setState('open');
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg?.event === 'error') {
          fatal = true;
          setError(msg.message);
          setState('error');
          return;
        }
        if (msg?.event === 'end') {
          fatal = true;
          return;
        }
        handler.current(msg as T);
      };
      ws.onclose = () => {
        if (disposed) return;
        if (fatal) {
          setState((s) => (s === 'error' ? s : 'closed'));
          return;
        }
        setState('connecting');
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [path, enabled]);

  return { state, error };
}
