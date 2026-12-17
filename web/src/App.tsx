import { useEffect, useRef, useState } from 'react';
import example from '../../samples/motorLatch.json?raw';
import { bindHardware, type Compilation } from './compiler/compile';
import { importProgram } from './ir/import';
import { decodeUtf8, NotUtf8Error } from './ir/strict';
import { limits } from './ir/types';
import HardwareAssignments from './components/HardwareAssignments';
import BrainReadback from './components/BrainReadback';
import ProgramDownload from './components/ProgramDownload';
import { save } from './packaging/save';
import { isV5Binary, readV5File } from './packaging/v5';
import { validateAssignments } from './hardware/assignments';
import type { Assignments } from './hardware/types';

export default function App() {
  const [result, setResult] = useState<Compilation | null>(null);
  const [compiled, setCompiled] = useState(false);
  const [reading, setReading] = useState(false);
  const [filename, setFilename] = useState('');
  const [assignments, setAssignments] = useState<Assignments>({});
  const [importOpen, setImportOpen] = useState(false);
  const changeProgram = useRef<HTMLButtonElement>(null);
  const loaded = result?.ok === true;
  const importExpanded = !loaded || importOpen;
  const request = useRef(0);

  useEffect(() => {
    if (loaded && !importOpen) changeProgram.current?.focus({ preventScroll: true });
  }, [loaded, importOpen]);
  const tags = result?.ok ? result.summary.hardwareTags : [];
  const validation = validateAssignments(tags, assignments);
  const artifact = result?.ok && validation.ok ? bindHardware(result.program, validation.hardware) : null;
  const download = artifact?.ok ? artifact.program : null;

  function inspect(text: string) {
    const imported = importProgram(text);
    setCompiled(imported.compiled);
    setResult(imported.result);
    setImportOpen(false);
    setAssignments(imported.assignments);
  }

  async function importFile(file: File) {
    const current = ++request.current;
    setResult(null);
    setAssignments({});
    setFilename(file.name);
    const binary = isV5Binary(file);
    if (!binary && file.size > limits.importBytes) {
      setResult({ ok: false, message: 'The file exceeds the 1 MiB import limit.' });
      return;
    }
    setReading(true);
    try {
      let text: string;
      if (binary) {
        const { program, project } = await readV5File(file);
        if (project) throw new Error('This binary holds a ladder editor program. Use Import VEX binary on the Ladder editor page.');
        text = program;
      } else text = decodeUtf8(new Uint8Array(await file.arrayBuffer()), file.name);
      if (current === request.current) inspect(text);
    } catch (cause) {
      const message = (binary || cause instanceof NotUtf8Error) && cause instanceof Error ? cause.message : 'The file could not be read. Try importing it again.';
      if (current === request.current) setResult({ ok: false, message });
    } finally {
      if (current === request.current) setReading(false);
    }
  }

  return <main>
    <header>
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}plc-brain.svg`} width="48" height="48" alt="" />
        <span className="eyebrow">PERRY HIGH CS / VEX V5</span>
      </div>
      <h1>Ladder logic on VEX hardware.</h1>
      <p>Prepare a MakersDeck program for the VEX V5 Brain.</p>
    </header>
    <div className={`workflow-cards${loaded ? ' is-loaded' : ''}`}>
    <div className="program-sidebar">
    <section className="panel" aria-labelledby="import-title">
      <div className="step">{loaded ? '01 / PROGRAM' : '01 / IMPORT'}</div>
      <div className="section-heading">
        <h2 id="import-title">{result?.ok ? result.summary.name : 'Import a program'}</h2>
        {loaded && <span className="badge">{compiled ? 'VEX PLC' : 'Ladder'}</span>}
      </div>
      {loaded && <>
        <p role="status" className="import-status">Imported {filename}</p>
        <button ref={changeProgram} className="secondary import-toggle" aria-expanded={importExpanded}
          aria-controls="import-controls" onClick={() => setImportOpen(open => !open)}>
          {importOpen ? 'Close import' : 'Change program'}
        </button>
      </>}
      <div id="import-controls" hidden={!importExpanded}>
      <p>Choose a MakersDeck Ladder export, a compiled VEX PLC JSON file, or a downloaded VEX binary.</p>
      <label htmlFor="program-file">Program file</label>
      <input id="program-file" type="file" accept=".json,application/json,.bin" disabled={reading}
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
      </div>
      {result?.ok && <div className="summary">
        <h3>Program overview</h3>
        <dl className="program-details">
          {compiled ? <div><dt>Networks</dt><dd>{result.program.networks.length}</dd></div> : <>
            <div><dt>Nodes</dt><dd>{result.summary.nodes}</dd></div>
            <div><dt>Wires</dt><dd>{result.summary.wires}</dd></div>
          </>}
          <div><dt>Tags</dt><dd>{result.summary.tags.length}</dd></div>
        </dl>
        <h4>Program tags</h4>
        <ul className="tag-list" aria-label="Program tags">
          {result.summary.tags.map(tag => <li key={tag}><code>{tag}</code></li>)}
        </ul>
        {result.summary.tags.length === 0 && <p>No tags found.</p>}
      </div>}
      {download && <ProgramDownload program={download} />}
    </section>
    </div>
    {result?.ok && <>
    <section className="panel" aria-labelledby="hardware-title">
      <div className="step">02 / HARDWARE</div>
      <h2 id="hardware-title">Assign inputs &amp; outputs</h2>
      <HardwareAssignments tags={tags} assignments={assignments} validation={validation}
        onChange={(name, draft) => setAssignments(previous => ({ ...previous, [name]: draft }))} />
      {artifact && !artifact.ok && <p role="alert" className="error">{artifact.message}</p>}
    </section>
    </>}
    </div>
    <footer>Perry High CS · VEX PLC · <a href={import.meta.env.BASE_URL}>Ladder editor</a></footer>
    <BrainReadback title="Download from Brain" button="Download PLC JSON" onRead={({ program, project }, slot) => {
      if (project) throw new Error('This slot holds a ladder editor program. Open it on the Ladder editor page.');
      save(new Blob([program], { type: 'application/json' }), `slot-${slot}.vex-plc.json`);
      return `PLC program downloaded from slot ${slot}.`;
    }} />

  </main>;
}
