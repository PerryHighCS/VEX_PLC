import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ChangeEvent } from 'react';
import { bindHardware } from '../compiler/compile';
import { compileProject } from '../compiler/ladder';
import { validateAssignments } from '../hardware/assignments';
import { fileName, save } from '../packaging/save';
import { isV5Binary, programJson, readV5File } from '../packaging/v5';
import { buildV5Binary } from '../transfer/v5';
import { hardwareTags, openProject, saveProject } from '../project/file';
import { projectLimits, type Project } from '../project/types';
import BrainPanel, { type BrainTask } from './BrainPanel';
import CommitField from './CommitField';
import { draftKey, loadDraft, storeDraft, type Draft } from './draft';
import { blankProject, branchSelected, canBranch, insertCoil, insertContact, insertRung, locate, moveTo, resize,
  tagNameProblem, tagUses, untitled, type Edit, type Selection } from './edit';
import { latchExample } from './example';
import { editorReducer, startEditor } from './history';
import Inspector from './Inspector';
import ProgramMenu from './ProgramMenu';
import LadderCanvas, { LeafSymbol } from './LadderCanvas';
import TabBar from './TabBar';
import Toast, { type Notice } from './Toast';
import { TagTable } from './Tags';
import './editor.css';

const key = draftKey(import.meta.env.BASE_URL);
// Programs that hold no work of the student's own.
const untouched = [blankProject(), latchExample()].map(saveProject);
const saveShortcut = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? { shown: '⌘S', keys: 'Meta+S' } : { shown: 'Ctrl+S', keys: 'Control+S' };
function firstDraft(): Draft {
  try { return loadDraft(localStorage, key); } catch { return { project: null, unreadable: null, unsaved: false }; }
}

export default function EditorApp() {
  const [draft] = useState(firstDraft);
  const [state, dispatch] = useReducer(editorReducer, draft.project, project => startEditor(project ?? blankProject()));
  const { project, text, sel } = state;
  const [savedText, setSavedText] = useState(draft.unsaved ? null : text);
  const unsaved = text !== savedText && !untouched.includes(text);
  const [notice, setNotice] = useState<Notice | null>(draft.project ? { text: 'Restored the draft saved in this browser.' } : null);
  const dismiss = useCallback(() => setNotice(null), []);
  const [error, setError] = useState('');
  const [autosave, setAutosave] = useState<'saved' | 'failed'>('saved');
  const [tab, setTab] = useState<'ladder' | 'tags'>('ladder');
  const [brainOpen, setBrainOpen] = useState(false);
  const [brainTask, setBrainTask] = useState<BrainTask>('upload');
  const showBrain = (task: BrainTask) => { setBrainTask(task); setBrainOpen(true); };
  const fileInput = useRef<HTMLInputElement>(null);
  const binaryInput = useRef<HTMLInputElement>(null);
  const editField = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

  const compiled = useMemo(() => compileProject(project), [project]);
  const problems = useMemo(() => {
    const found = new Map<number, string[]>();
    if (!compiled.ok) for (const { message: problem, sourceId } of compiled.diagnostics) {
      if (sourceId !== undefined) found.set(sourceId, [...(found.get(sourceId) ?? []), problem]);
    }
    return found;
  }, [compiled]);
  // Only tags on the ladder need a port, including while the ladder is unfinished.
  const uses = useMemo(() => tagUses(project), [project]);
  const mapped = hardwareTags(project.tags.filter(tag => uses.has(tag.name)));
  const validation = validateAssignments(mapped, project.hardware);
  const unready = mapped.filter(({ name }) => Object.keys(validation.errors[name]).length).map(({ name }) => name);
  const bound = compiled.ok && validation.ok ? bindHardware(compiled.program, validation.hardware) : null;

  const change = (edit: (project: Project, sel: Selection) => Edit | Project, merge?: string) => {
    setError('');
    dispatch({ type: 'edit', change: edit, merge });
  };
  function replace(next: Project, what: string) {
    change(() => ({ project: next, sel: next.rungs.length ? { rung: 0, trail: [] } : null }));
    setTab('ladder');
    setNotice({ text: what });
  }

  useEffect(() => {
    try { storeDraft(localStorage, key, text, unsaved); setAutosave('saved'); } catch { setAutosave('failed'); }
  }, [text, unsaved]);
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsaved]);

  function saveFile() {
    setError('');
    try {
      save(new Blob([text], { type: 'application/json' }), `${fileName(project.name)}.vex-ladder.json`);
      setSavedText(text);
    } catch { setError('The project could not be saved. Try again.'); }
  }
  async function exportBinary() {
    if (!bound?.ok) return;
    setError('');
    const name = `${fileName(project.name)}.bin`;
    try {
      save(new Blob([await buildV5Binary(programJson(bound.program), text)], { type: 'application/octet-stream' }), name);
      setSavedText(text); // The file holds the diagram too.
      setNotice({ text: `Exported ${name}. Upload it to a Brain yourself, or import it here later.` });
    } catch (cause) { setError(`Could not export the VEX binary. ${cause instanceof Error ? cause.message : ''}`); }
  }
  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void openFile(file);
    event.target.value = '';
  }
  async function openFile(file: File) {
    setError('');
    const binary = isV5Binary(file);
    if (!binary && file.size > projectLimits.bytes) { setError('The project exceeds the 1 MiB file limit.'); return; }
    try {
      let text: string | null;
      if (binary) {
        try { text = (await readV5File(file)).project; }
        catch (cause) { setError(`Could not open ${file.name}. ${cause instanceof Error ? cause.message : ''}`); return; }
        if (text === null) {
          setError(`${file.name} has no ladder diagram. Open it on the MakersDeck converter page instead.`);
          return;
        }
      } else text = await file.text();
      const opened = openProject(text);
      if (opened.ok) {
        replace(opened.project, `Opened ${file.name}.`);
        setSavedText(saveProject(opened.project));
      }
      else setError(`Could not open ${file.name}. ${opened.message}`);
    } catch { setError(`Could not read ${file.name}. Try again.`); }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return;
      const letter = event.key.toLowerCase();
      const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
      if (letter === 's') { event.preventDefault(); saveFile(); }
      else if (!typing && (letter === 'y' || (letter === 'z' && event.shiftKey))) { event.preventDefault(); dispatch({ type: 'redo' }); }
      else if (!typing && letter === 'z') { event.preventDefault(); dispatch({ type: 'undo' }); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const problemCount = compiled.ok ? 0 : compiled.diagnostics.length;
  const exportBlocked = problemCount ? 'Fix the ladder problems first' : unready.length ? 'Set up the tags first' :
    bound?.ok ? undefined : 'The program is too large';
  const status = problemCount ? `${problemCount} ${problemCount === 1 ? 'problem' : 'problems'} to fix` :
    unready.length ? `No errors. Next, set up ${unready.join(', ')} in Tags.` :
    bound?.ok ? 'No errors. Ready to upload.' : 'No errors, but the program is too large to upload.';
  return <main className="editor">
    <header>
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}plc-brain.svg`} width="40" height="40" alt="" />
        <h1>VEX PLC ladder editor</h1>
        <a href={`${import.meta.env.BASE_URL}makersdeck/`}>MakersDeck converter</a>
      </div>
    </header>

    <div className="panel">
      <section aria-labelledby="program-title">
        <h2 id="program-title" className="visually-hidden">Program</h2>
        <div className="file-bar">
          <ProgramMenu groups={[
            { label: 'File', items: [
              { label: 'New', icon: 'new', onSelect: () => replace(blankProject(), 'Started a new program.') },
              { label: 'Open', icon: 'open', onSelect: () => fileInput.current!.click() },
              { label: 'Save', icon: 'save', shortcut: saveShortcut, onSelect: saveFile },
            ] },
            { label: 'Brain', items: [
              { label: 'Upload to Brain', icon: 'upload', onSelect: () => showBrain('upload') },
              { label: 'Download from Brain', icon: 'download', onSelect: () => showBrain('download') },
            ] },
            { label: 'VEX binary', items: [
              { label: 'Import VEX binary', icon: 'import', onSelect: () => binaryInput.current!.click() },
              { label: 'Export VEX binary', icon: 'export', blocked: exportBlocked, onSelect: () => void exportBinary() },
            ] },
            { label: 'Example', items: [
              { label: 'Load example', icon: 'example', onSelect: () => replace(latchExample(), 'Loaded the motor-latch example.') },
            ] },
          ]} />
          <input ref={fileInput} type="file" hidden accept=".json,application/json" aria-label="Open a ladder project" onChange={chooseFile} />
          <input ref={binaryInput} type="file" hidden accept=".bin" aria-label="Import a VEX binary" onChange={chooseFile} />
          <CommitField label="Program name" hideLabel placeholder="Program name" value={project.name === untitled ? '' : project.name} onCommit={entered => {
            const name = entered || untitled;
            const problem = tagNameProblem({ ...project, tags: [] }, name) && 'Use a program name of at most 128 bytes.';
            if (!problem) change(current => ({ ...current, name }));
            return problem || null;
          }} />
        </div>
        <p className="note file-status" role="status">{autosave === 'failed' && 'This browser could not keep a draft. Use Save to keep your work.'}</p>
        {(error || state.refused) && <p role="alert" className="error">{error || `That change was not made. ${state.refused}`}</p>}
        {draft.unreadable && <p role="alert" className="error">The draft saved in this browser could not be opened.{' '}
          <button type="button" className="secondary" onClick={() => save(new Blob([draft.unreadable!], { type: 'application/json' }), 'unreadable-draft.json')}>Download it</button></p>}
      </section>
      <TabBar label="Program parts" current={tab} onSelect={setTab} tabs={[
        { id: 'ladder', label: 'Ladder', warning: problemCount ? `${problemCount} ${problemCount === 1 ? 'problem' : 'problems'} to fix` : '' },
        { id: 'tags', label: 'Tags', warning: unready.length ? `${unready.length} to set up` : '' },
      ]}>
        <button type="button" className="secondary" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })}>Undo</button>
        <button type="button" className="secondary" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })}>Redo</button>
      </TabBar>
      <div id="ladder-panel" role="tabpanel" aria-labelledby="ladder-tab" hidden={tab !== 'ladder'}>
        <h2 className="visually-hidden">Ladder</h2>
        <div className="toolbar" role="group" aria-label="Add to ladder">
          <button type="button" className="secondary" onClick={() => change((current, at) => insertContact(current, at, 'no'))}><LeafSymbol type="no" />Normally open</button>
          <button type="button" className="secondary" onClick={() => change((current, at) => insertContact(current, at, 'nc'))}><LeafSymbol type="nc" />Normally closed</button>
          <button type="button" className="secondary" onClick={() => change(insertCoil)}><LeafSymbol type="coil" />Coil</button>
          <button type="button" className="secondary" disabled={!canBranch(project, sel)} title="Select an element, then add a path in parallel with it"
            onClick={() => change(branchSelected)}>
            <svg className="leaf-symbol" viewBox="0 0 64 32" width="64" height="32" aria-hidden="true"><path d="M0 8H64M14 8V26H50V8" /></svg>Branch</button>
        </div>
        <div className="workspace">
          <div className="canvas-column">
            <LadderCanvas project={project} sel={sel} problems={problems} onSelect={next => dispatch({ type: 'select', sel: next })}
              onChange={edit => change(edit)} onMove={(from, slot) => change(current => moveTo(current, from, slot))}
              onResize={(branch, side, by) => change(current => resize(current, branch, side, by))}
              onEdit={() => setTimeout(() => editField.current?.focus(), 0)} />
            {!project.rungs.length && <p className="note">This program has no rungs. Add one to start.</p>}
            <button type="button" className="secondary add-rung" onClick={() => change(current => insertRung(current, null))}><span aria-hidden="true">＋ </span>Add rung</button>
          </div>
          <aside aria-label="Selected item"><Inspector project={project} sel={sel} problems={problems} editField={editField} onChange={change} /></aside>
        </div>
        <p className={`ladder-status${problemCount ? ' has-problems' : ''}`} role="status"><span aria-hidden="true">{problemCount ? '⚠ ' : '✓ '}</span>{status}</p>
        {!compiled.ok && <ul className="problems" aria-label="Ladder problems">{compiled.diagnostics.map((diagnostic, index) => {
          const at = diagnostic.sourceId === undefined ? null : locate(project, diagnostic.sourceId);
          return <li key={index}>{at ? <button type="button" onClick={() => dispatch({ type: 'select', sel: at })}>Rung {at.rung + 1}: {diagnostic.message}</button> : diagnostic.message}</li>;
        })}</ul>}
      </div>
      <div id="tags-panel" role="tabpanel" aria-labelledby="tags-tab" hidden={tab !== 'tags'}>
        <h2 className="visually-hidden">Tags</h2>
        <TagTable project={project} onChange={change} />
      </div>
    </div>

    <BrainPanel open={brainOpen} task={brainTask} onClose={() => setBrainOpen(false)} program={bound?.ok ? bound.program : null} project={text}
      blocked={<>
        {problemCount > 0 && <p className="note">Fix the {problemCount === 1 ? 'problem' : `${problemCount} problems`} listed on the Ladder tab first.</p>}
        {unready.length > 0 && <p className="note">Choose a device and port in Tags for: {unready.join(', ')}.</p>}
        {bound && !bound.ok && <p role="alert" className="error">{bound.message}</p>}
      </>}
      onRead={({ project: stored }, slot) => {
        if (!stored) throw new Error('This slot has no ladder diagram. Use Download from Brain on the MakersDeck converter page instead.');
        const opened = openProject(stored);
        if (!opened.ok) throw new Error(opened.message);
        replace(opened.project, `Downloaded the program from slot ${slot}.`);
        setSavedText(saveProject(opened.project));
        setBrainOpen(false);
        return '';
      }} />
    <Toast notice={notice} onDone={dismiss} />
    <footer>Perry High CS · VEX PLC · <a href={`${import.meta.env.BASE_URL}third-party-notices.txt`}>Third-party notices</a></footer>
  </main>;
}
