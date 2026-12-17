import { useCallback, useEffect, useRef, useState } from 'react';

import { HubCommand, HubSnapshot, SnapshotMessage } from '../shared/protocol';

export type Send = (command: HubCommand) => void;

/**
 * The hub's WebSocket: full-state snapshots in, commands out. Reconnects on
 * its own, so a hub restart only blanks the UI for a second.
 */
export function useHub(): {
  snapshot: HubSnapshot | null;
  connected: boolean;
  send: Send;
} {
  const [snapshot, setSnapshot] = useState<HubSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;
    const open = (): void => {
      const socket = new WebSocket(`ws://${location.host}/ws`);
      socketRef.current = socket;
      socket.onopen = () => setConnected(true);
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as SnapshotMessage;
        if (message.type === 'snapshot') setSnapshot(message.snapshot);
      };
      socket.onclose = () => {
        setConnected(false);
        if (!disposed) retry = window.setTimeout(open, 1000);
      };
    };
    open();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socketRef.current?.close();
    };
  }, []);

  const send = useCallback<Send>(
    (command) => socketRef.current?.send(JSON.stringify(command)),
    [],
  );

  return { snapshot, connected, send };
}

/** Wall clock that ticks once a second, for elapsed-time readouts. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export const isLive = (snapshot: HubSnapshot | null): boolean =>
  snapshot?.session != null && snapshot.session.endedAt === null;
