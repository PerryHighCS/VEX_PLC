import { useRef, useState } from 'react';
import example from '../../samples/motorLatch.json?raw';
import { inspectExport, type Inspection } from './compiler/inspect';
import { limits } from './ir/types';

export default function App() {
  const [result, setResult] = useState<Inspection | null>(null);
  const [reading, setReading] = useState(false);
  const request = useRef(0);

  async function importFile(file: File) {
    const current = ++request.current;
    setResult(null);
    if (file.size > limits.importBytes) {
      setResult({ ok: false, message: 'The file exceeds the 1 MiB import limit.' });
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (current === request.current) setResult(inspectExport(text));
    } catch {
      if (current === request.current) setResult({ ok: false, message: 'The file could not be read. Try importing it again.' });
    } finally {
      if (current === request.current) setReading(false);
    }
  }

  return <main>
    <header>
      <span className="eyebrow">PERRY HIGH CS / VEX V5</span>
      <h1>Your ladder logic.<br /><span>Real hardware.</span></h1>
      <p>Prepare a MakersDeck program for the VEX V5 Brain.</p>
    </header>
    <section className="panel" aria-labelledby="import-title">
      <div className="step">01 / IMPORT</div>
      <h2 id="import-title">Start with your MakersDeck export</h2>
      <p>Choose a Ladder JSON file. Your file stays in this browser.</p>
      <label htmlFor="program-file">MakersDeck JSON file</label>
      <input id="program-file" type="file" accept=".json,application/json" disabled={reading}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = '';
        }} />
      <button className="secondary" disabled={reading} onClick={() => {
        ++request.current;
        setResult(inspectExport(example));
      }}>Load motor-latch example</button>
      {reading && <p role="status">Reading your program…</p>}
      {result && !result.ok && <p role="alert" className="error">{result.message}</p>}
      {result?.ok && <div role="status" className="summary">
        <h3>{result.summary.name}</h3>
        <p>{result.summary.nodes} nodes · {result.summary.wires} wires</p>
        <p>Tags: {result.summary.tags.join(', ') || 'None'}</p>
        <p>Initial file checks passed. Full graph validation is pending.</p>
      </div>}
    </section>
    <section className="panel" aria-labelledby="next-title">
      <div className="step">02 / NEXT</div>
      <h2 id="next-title">From diagram to Brain</h2>
      <p>This is the development scaffold. Compilation, hardware mapping, and program export are the next implementation steps.</p>
      <button disabled>Download VEX PLC program</button>
      <p className="note">The first release will support Boolean contacts and coils. Timers, counters, and FBD will follow.</p>
    </section>
    <footer>Build and simulate in MakersDeck → convert here → transfer to the Brain’s SD card.</footer>
  </main>;
}
