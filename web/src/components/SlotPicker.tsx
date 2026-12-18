import { useId, useState } from 'react';
import type { ZerobaseSlotNumber } from '@v5x/serial';
import ConfirmDialog from '../editor/ConfirmDialog';
import { icons } from '../editor/LadderCanvas';
import type { SlotContents } from '../transfer/read-slot';
import { runtimeVersion } from '../packaging/v5';
import { eraseSlotV5, upgradeSlotV5 } from '../transfer/v5';
import { useBrainConnection, useConnect } from './BrainConnection';

/**
 * The Brain's eight slots as a list to choose from. Once the Brain's programs are listed, each row shows its
 * program's name or Empty, a button at the top lists them again, and a trash can deletes a slot's program after
 * asking. A program packaged with an older Brain application, or one with no version mark, offers an upgrade. With requireProgram, empty slots cannot be chosen, as when reading one.
 */
export default function SlotPicker({ legend, slots, value, disabled, requireProgram, onChange }: {
  legend: string;
  slots: SlotContents | null;
  value: number | null;
  disabled: boolean;
  requireProgram?: boolean;
  onChange: (slot: number) => void;
}) {
  const name = useId();
  const { connected, busy: brainBusy, runtimes } = useBrainConnection();
  const { busy, error: listError, connect } = useConnect();
  const [deleting, setDeleting] = useState<number | null>(null);
  const [erasing, setErasing] = useState('');
  const [eraseError, setEraseError] = useState('');
  // Locked while anything uses the Brain, here or elsewhere: one operation at a time.
  const locked = disabled || brainBusy || Boolean(busy) || Boolean(erasing);
  async function upgrade(slot: number) {
    setEraseError('');
    setErasing(`Upgrading slot ${slot + 1}…`);
    try {
      await upgradeSlotV5(navigator.serial, slot as ZerobaseSlotNumber, setErasing);
    } catch (cause) {
      setEraseError(`Could not upgrade the program. ${cause instanceof Error ? cause.message : ''}`);
    } finally {
      setErasing('');
    }
  }
  async function erase(slot: number) {
    setDeleting(null);
    setEraseError('');
    setErasing(`Deleting slot ${slot + 1}…`);
    try {
      await eraseSlotV5(navigator.serial, slot as ZerobaseSlotNumber, setErasing);
    } catch (cause) {
      setEraseError(`Could not delete the program. ${cause instanceof Error ? cause.message : ''}`);
    } finally {
      setErasing('');
    }
  }
  const held = (index: number) => slots ? slots[index] : undefined;
  return <div className="slot-picker">
    <div className="slot-picker-head">
      <span id={`${name}-legend`} className="slot-legend">{legend}</span>
      {connected && <button type="button" className="secondary icon-button" aria-label="Refresh the slot list" title="Refresh the slot list"
        disabled={locked} aria-busy={Boolean(busy)} onClick={() => void connect()}>
        <svg className={busy ? 'spinning' : undefined} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M20 12A8 8 0 1 1 17.7 6.3M20 4V9H15" /></svg>
      </button>}
    </div>
    <div className="slot-pills" role="radiogroup" aria-labelledby={`${name}-legend`}>
      {Array.from({ length: 8 }, (_, index) => {
        const program = held(index);
        const empty = slots !== null && program === null;
        return <div key={index} className={`slot-row${empty ? ' empty' : ''}`}>
          <label className="slot-pill">
            <input type="radio" name={name} value={index} checked={value === index} disabled={locked || (requireProgram && empty)}
              onChange={() => onChange(index)} />
            <span className="slot-number">Slot {index + 1}</span>
            {slots && <span className="slot-program">{program ?? 'Empty'}</span>}
          </label>
          {connected && program && (runtimes?.[index] === 'unknown' || (typeof runtimes?.[index] === 'number' && (runtimes[index] as number) < runtimeVersion)) &&
            <button type="button" className="secondary icon-button slot-upgrade" disabled={locked} aria-label={`Upgrade ${program} in slot ${index + 1}`}
              title={runtimes?.[index] === 'unknown' ? 'Package this program again with the current VEX PLC software. It has no version mark, so it may be older.' :
                `Made with VEX PLC software version ${String(runtimes?.[index])}. Package it again with version ${runtimeVersion}.`}
              onClick={() => void upgrade(index)}>
              {/* A dashed shaft under a solid head: a newer version waiting to go up. */}
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M12 21V9" strokeDasharray="2 3.5" /><path d="M6 10L12 4L18 10" /></svg>
            </button>}
          {connected && program && <button type="button" className="secondary icon-button slot-delete" disabled={locked}
            aria-label={`Delete ${program} from slot ${index + 1}`} title="Delete this program from the Brain" onClick={() => setDeleting(index)}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={icons.remove} /></svg>
          </button>}
        </div>;
      })}
    </div>
    {connected && !slots && !busy && !brainBusy && <p className="note">The slots could not be listed. Refresh to see what each one holds.</p>}
    {erasing && <p role="status" className="note">{erasing}</p>}
    {(listError || eraseError) && <p role="alert" className="error">{listError || eraseError}</p>}
    {/* Closes if the Brain is let go meanwhile, so a delete never reaches another Brain. */}
    <ConfirmDialog open={deleting !== null && Boolean(connected)} title={`Delete the program in slot ${(deleting ?? 0) + 1}?`} confirm="Delete program"
      onCancel={() => setDeleting(null)} onConfirm={() => void erase(deleting!)}>
      {deleting !== null && held(deleting)} will be removed from the Brain. This cannot be undone.
    </ConfirmDialog>
  </div>;
}
