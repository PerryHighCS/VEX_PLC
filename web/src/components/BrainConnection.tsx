import { useState, useSyncExternalStore } from 'react';
import { brainConnection, connectV5, disconnectBrain, watchBrainConnection } from '../transfer/v5';

/** The port kept for VEX transfers, if any, what its slots hold, and why the last one was let go. */
export const useBrainConnection = () => useSyncExternalStore(watchBrainConnection, brainConnection);

/** Connect, or list the slots again, with what is happening and any error. */
export function useConnect() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function connect() {
    setError('');
    setBusy(brainConnection().connected ? 'Connecting to VEX…' : 'Choose a VEX device…');
    try {
      await connectV5(navigator.serial, setBusy);
    } catch (cause) {
      setError(`Could not list the Brain's programs. ${cause instanceof Error ? cause.message : ''}`);
    } finally {
      setBusy('');
    }
  }
  return { busy, error, connect };
}

/** At the head of the Brain panel: Connect before any transfer, or Disconnect. */
export default function BrainConnectionStatus() {
  const { connected, notice, busy: brainBusy } = useBrainConnection();
  const { busy, error, connect } = useConnect();
  return <div className="brain-connection">
    <p role="status" className={connected ? undefined : 'note'}>
      {busy || (connected ? <><span className="connected-dot" aria-hidden="true" />Connected: {connected}</> :
        notice || 'Not connected.')}
    </p>
    {/* Disconnect waits for a running transfer, which it cannot stop, so the panel never says disconnected while one writes. */}
    {connected ? <button type="button" className="secondary" disabled={brainBusy} onClick={disconnectBrain}>Disconnect</button> :
      <button type="button" disabled={Boolean(busy) || brainBusy} onClick={() => void connect()}>Connect</button>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
