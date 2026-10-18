import { useRef, useState } from 'react';
import example from '../../samples/motorLatch.json?raw';
import { inspectExport, type Inspection } from './compiler/inspect';
import { limits } from './ir/types';
import HardwareAssignments from './components/HardwareAssignments';
import { createAssignments, validateAssignments } from './hardware/assignments';
import type { Assignments } from './hardware/types';

export default function App() {
  const [result, setResult] = useState<Inspection | null>(null);
  const [reading, setReading] = useState(false);
  const [filename, setFilename] = useState('');
  const [assignments, setAssignments] = useState<Assignments>({});
  const request = useRef(0);
  const tags = result?.ok ? result.summary.hardwareTags : [];
  const validation = validateAssignments(tags, assignments);

  function inspect(text: string) {
    const inspection = inspectExport(text);
    setResult(inspection);
    setAssignments(inspection.ok ? createAssignments(inspection.summary.hardwareTags) : {});
  }

  async function importFile(file: File) {
    const current = ++request.current;
    setResult(null);
    setAssignments({});
    setFilename(file.name);
    if (file.size > limits.importBytes) {
      setResult({ ok: false, message: 'The file exceeds the 1 MiB import limit.' });
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (current === request.current) inspect(text);
    } catch {
      if (current === request.current) setResult({ ok: false, message: 'The file could not be read. Try importing it again.' });
    } finally {
      if (current === request.current) setReading(false);
    }
  }

  return <main>
    <header>
      <span className="eyebrow">PERRY HIGH CS / VEX V5</span>
      <h1>Ladder logic on VEX hardware.</h1>
      <p>Prepare a MakersDeck program for the VEX V5 Brain.</p>
    </header>
    <div className="workflow-cards">
    <div className="program-sidebar">
    <section className="panel" aria-labelledby="import-title">
      <div className="step">01 / IMPORT</div>
      <h2 id="import-title">Start with your MakersDeck export</h2>
      <p>Choose a Ladder JSON file exported from MakersDeck.</p>
      <label htmlFor="program-file">MakersDeck JSON file</label>
      <input id="program-file" type="file" accept=".json,application/json" disabled={reading}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = '';
        }} />
      <button className="secondary" disabled={reading} onClick={() => {
        ++request.current;
        setFilename('motorLatch.json');
        inspect(example);
      }}>Load motor-latch example</button>
      {reading && <p role="status">Reading your program…</p>}
      {result && !result.ok && <p role="alert" className="error">{result.message}</p>}
      {result?.ok && <p role="status" className="import-status">Imported {filename}</p>}
    </section>
    <section className="panel" aria-labelledby="program-title">
      <div className="section-heading">
        <div>
          <div className="step">02 / PROGRAM</div>
          <h2 id="program-title">Program overview</h2>
        </div>
        {result?.ok && <span className="badge">Ladder</span>}
      </div>
      {result?.ok ? <div className="summary">
        <h3>{result.summary.name}</h3>
        <dl className="program-details">
          <div><dt>Nodes</dt><dd>{result.summary.nodes}</dd></div>
          <div><dt>Wires</dt><dd>{result.summary.wires}</dd></div>
          <div><dt>Tags</dt><dd>{result.summary.tags.length}</dd></div>
        </dl>
        <h4>Program tags</h4>
        <ul className="tag-list" aria-label="Program tags">
          {result.summary.tags.map(tag => <li key={tag}><code>{tag}</code></li>)}
        </ul>
        {result.summary.tags.length === 0 && <p>No tags found.</p>}
      </div> : <p className="empty-state">Import a program to view its details.</p>}
    </section>
    </div>
    <div className="hardware-workspace">
    <section className="panel" aria-labelledby="hardware-title">
      <div className="step">03 / HARDWARE</div>
      <h2 id="hardware-title">Assign inputs &amp; outputs</h2>
      {result?.ok ? <HardwareAssignments tags={tags} assignments={assignments} validation={validation}
        onChange={(name, draft) => setAssignments(previous => ({ ...previous, [name]: draft }))} />
        : <p className="empty-state">Import a program to assign its hardware.</p>}
    </section>
    <section className="panel" aria-labelledby="next-title">
      <div className="section-heading">
        <div>
          <div className="step">04 / DOWNLOAD</div>
          <h2 id="next-title">Transfer to the Brain</h2>
        </div>
        <span className="badge neutral">Not ready</span>
      </div>
      <p>Download the compiled program, copy it to the Brain’s SD card, and start the VEX PLC application.</p>
      <button disabled aria-describedby="download-status">Download VEX PLC program</button>
      <p id="download-status" className="note">{!result?.ok ? 'Import a program to get started.' :
        !validation.ok ? 'Complete the hardware assignments before downloading.' : 'No compiled program available.'}</p>
    </section>
    </div>
    </div>
    <footer>Perry High CS · VEX PLC</footer>
  </main>;
}
