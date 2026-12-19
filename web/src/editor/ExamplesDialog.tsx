import { useEffect, useId, useRef, useState } from 'react';
import type { Project } from '../project/types';
import { exampleGroups, neededHardware } from './example';

const deviceIcons = {
  button: 'M3 19H21M5 19V15H19V19M8 15A4 4 0 0 1 16 15',
  sensor: 'M4 17A8 8 0 0 1 20 17M12 17L16 10M3 17H21',
  led: 'M8 14V9A4 4 0 0 1 16 9V14ZM6 14H18M10 14V21M14 14V19',
  motor: 'M5 12A7 7 0 1 0 19 12A7 7 0 1 0 5 12M9 15V9L12 13L15 9V15',
} as const;
const deviceNames = {
  button: ['a button', 'buttons'], sensor: ['an analog sensor', 'analog sensors'], led: ['an LED', 'LEDs'], motor: ['a motor', 'motors'],
} as const;
const shortNames = { button: ['Button', 'buttons'], sensor: ['Sensor', 'sensors'], led: ['LED', 'LEDs'], motor: ['Motor', 'motors'] } as const;
function needsText(needs: ReturnType<typeof neededHardware>) {
  const parts = needs.map(({ device, count }) => count === 1 ? deviceNames[device][0] : `${count} ${deviceNames[device][1]}`);
  return `Needs ${parts.join(' and ')}.`;
}

/** Lists the examples by group, each with what it shows. Choosing one loads it in place of the program. */
export default function ExamplesDialog({ open, onClose, onLoad }: {
  open: boolean;
  onClose: () => void;
  onLoad: (project: Project, name: string) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // Stays while the page is open, so a class working through one topic stays in it.
  const [section, setSection] = useState('');
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  return <dialog ref={dialog} className="examples-dialog" aria-labelledby={`${id}-title`} onCancel={onClose}
    onClose={() => { if (!dialog.current!.open) onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="section-heading">
      <h2 id={`${id}-title`}>Examples</h2>
      <button type="button" className="secondary" onClick={onClose}>Close</button>
    </div>
    <div className="examples-section">
      <label htmlFor={`${id}-section`}>Section</label>
      <select id={`${id}-section`} value={section} onChange={event => setSection(event.target.value)}>
        <option value="">All sections</option>
        {exampleGroups.map(group => <option key={group.title} value={group.title}>{group.title}</option>)}
      </select>
    </div>
    <div className="examples-list">
    {exampleGroups.map((group, g) => <section key={group.title} aria-labelledby={`${id}-${g}`} hidden={Boolean(section) && section !== group.title}>
      <h3 id={`${id}-${g}`}>{group.title}</h3>
      <ul>
        {group.examples.map((example, e) => <li key={example.name}>
          <button type="button" aria-labelledby={`${id}-${g}-${e}`} aria-describedby={`${id}-${g}-${e}-about ${id}-${g}-${e}-needs`}
            onClick={() => onLoad(example.build(), example.name)}>
            <strong id={`${id}-${g}-${e}`}>{example.name}</strong>
            <span id={`${id}-${g}-${e}-about`}>{example.summary}</span>
            <span className="needs">
              <span id={`${id}-${g}-${e}-needs`} className="visually-hidden">{needsText(neededHardware(example))}</span>
              {neededHardware(example).map(({ device, count }) => <span key={device} className="need" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="22" height="22"><path d={deviceIcons[device]} /></svg>
                {count === 1 ? shortNames[device][0] : `${count} ${shortNames[device][1]}`}
              </span>)}
            </span>
          </button>
        </li>)}
      </ul>
    </section>)}
    </div>
  </dialog>;
}
