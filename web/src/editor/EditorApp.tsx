import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { bindHardware } from '../compiler/bind';
import { compileProject } from '../compiler/ladder';
import { validateAssignments } from '../hardware/assignments';
import { fileName, save } from '../packaging/save';
import { fitsSlot, isV5Binary, programJson, readV5File } from '../packaging/v5';
import { buildV5Binary, disconnectBrain } from '../transfer/v5';
import { decodeUtf8, NotUtf8Error } from '../ir/strict';
import { hardwareTags, openProject, saveProject } from '../project/file';
import { decodeShare, encodeShare, longLink } from '../project/share';
import { leafGroups, projectLimits, type CoilType, type ContactType, type Project } from '../project/types';
import AddSplit from './AddSplit';
import BrainPanel, { type BrainTask } from './BrainPanel';
import { useBrainConnection } from '../components/BrainConnection';
import CommitField from './CommitField';
import ConfirmDialog from './ConfirmDialog';
import { browserLocks, discardDraft, discardKept, listOthers, rereadKept, withCopy, draftBase, listSetAside, loadDraft, openTab, pruneKept, storeDraft, type Draft, type Kept } from './draft';
import { blankProject, branchSelected, canBranch, insertCoil, insertContact, insertRung, locate, moveTo, resize,
  setDescription, tagNameProblem, tagUses, untitled, type Edit, type Selection } from './edit';
import { exampleGroups } from './example';
import ExamplesDialog from './ExamplesDialog';
import { editorReducer, startEditor } from './history';
import Inspector from './Inspector';
import { PrintedTags, useFitToPage } from './Print';
import ProgramMenu from './ProgramMenu';
import LadderCanvas from './LadderCanvas';
import type { LadderSel } from '../third_party/open-industry-project/ladderEdit';
import StatusBar from './StatusBar';
import StructuredTextDialog from './StructuredTextDialog';
import Toast, { type Notice } from './Toast';
import { integerTags, notBits, TagSidebar } from './Tags';
import './editor.css';

const base = draftBase(import.meta.env.BASE_URL);
// Programs that hold no work of the student's own.
const untouched = [blankProject(), ...exampleGroups.flatMap(group => group.examples.map(example => example.build()))].map(saveProject);
const saveShortcut = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? { shown: '⌘S', keys: 'Meta+S' } : { shown: 'Ctrl+S', keys: 'Control+S' };
const locks = browserLocks();
// How often an open tab reads the list of closed tabs' drafts again.
const refreshMs = 5000;
/** Whether this page is a reload, rather than a duplicated or restored tab. Unknown counts as a reload, which only waits. */
function reloaded() {
  try {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return entry ? entry.type === 'reload' : true;
  } catch { return true; }
}
/**
 * This tab's draft key, or null when the browser would not let it choose one, so it keeps no draft; its draft; the
 * drafts of tabs since closed; and whether tabs may share a draft, without locks.
 */
interface Start { key: string | null; draft: Draft; others: Kept[]; shared: boolean }
// Session storage read only when used, so a browser that refuses it starts each tab as a new one.
const session = { getItem: (name: string) => sessionStorage.getItem(name), setItem: (name: string, value: string) => sessionStorage.setItem(name, value) };
let starting: Promise<Start> | null = null;
/** Choose this tab's draft once, however often the editor mounts. */
function start(): Promise<Start> {
  starting ??= (async () => {
    try {
      const { key, others, copied } = await openTab(localStorage, session, locks, base, { untouched, reloading: reloaded() });
      // A copied tab opens what it copied, whatever the browser had room to keep.
      const draft = withCopy(loadDraft(localStorage, base, key), copied);
      return { key, draft, others, shared: !!locks.shared };
    } catch {
      return { key: null, draft: { project: null, unreadable: null, kept: true, unsaved: false, setAside: [] }, others: [], shared: !!locks.shared };
    }
  })();
  return starting;
}

/** Input types with no text to undo. */
const noTyping = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file']);

export default function EditorApp() {
  const [begun, setBegun] = useState<Start | null>(null);
  useEffect(() => {
    let live = true;
    void start().then(found => { if (live) setBegun(found); });
    return () => { live = false; };
  }, []);
  return begun ? <Editor start={begun} /> : <main className="editor" aria-busy="true" />;
}

function Editor({ start: { key, draft, others: closed, shared } }: { start: Start }) {
  // Drafts an editor could not open, kept in this browser until the student discards each one.
  const [setAside, setSetAside] = useState(draft.setAside);
  const keptAside = useRef(setAside);
  useLayoutEffect(() => { keptAside.current = setAside; });
  // Drafts of tabs since closed, kept until the student opens or discards each one.
  const [others, setOthers] = useState(closed);
  const keptOthers = useRef(others);
  useLayoutEffect(() => { keptOthers.current = others; });
  // Other tabs close while this one is open, so the list is read again whenever this tab comes back into focus.
  useEffect(() => {
    if (key === null) return;
    const refresh = () => {
      void (async () => {
        const free = await pruneKept(localStorage, locks, await listOthers(localStorage, locks, base, key), untouched);
        // A closed tab that held the ladder this tab keeps adds nothing, while this tab's draft still holds it.
        const mine = localStorage.getItem(key);
        setOthers(mine === null ? free : await pruneKept(localStorage, locks, free, [mine], { key, text: mine }));
      })().catch(() => { /* The list stays as it was. */ });
    };
    window.addEventListener('focus', refresh);
    // A closed tab lets go of its lock a moment after it closes, perhaps after this tab is back in focus, and a tab in
    // another window may close while this one keeps focus: so the list is also read again every few seconds.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, refreshMs);
    return () => { window.removeEventListener('focus', refresh); clearInterval(timer); };
  }, [key]);
  const [discardingKept, setDiscardingKept] = useState<{ kept: Kept; other: boolean } | null>(null);
  // The draft this editor could not open, until the student changes something or discards it. Without a copy set
  // aside, autosave waits rather than replace it.
  const [unreadable, setUnreadable] = useState(draft.unreadable);
  const [discardingUnreadable, setDiscardingUnreadable] = useState(false);
  const held = unreadable !== null && !draft.kept;
  const [state, dispatch] = useReducer(editorReducer, draft.project, project => startEditor(project ?? blankProject()));
  const { project, text, sel } = state;
  const [savedText, setSavedText] = useState(draft.unsaved ? null : text);
  const unsaved = text !== savedText && !untouched.includes(text);
  // The type each toolbar split button adds; choosing another type from its list changes it.
  const [contactType, setContactType] = useState<ContactType>('no');
  const [compareType, setCompareType] = useState<ContactType>('gt');
  const [coilType, setCoilType] = useState<CoilType>('coil');
  const [mathType, setMathType] = useState<CoilType>('add');
  const [blockType, setBlockType] = useState<CoilType>('ton');
  const [notice, setNotice] = useState<Notice | null>(draft.project ? { text: 'Restored the draft saved in this browser.' } : null);
  const dismiss = useCallback(() => setNotice(null), []);
  const [error, setError] = useState('');
  const [autosave, setAutosave] = useState<'saved' | 'failed'>('saved');
  // The tag list starts open where there is room for it beside the ladder.
  const [tagsOpen, setTagsOpen] = useState(() => !window.matchMedia('(max-width: 900px)').matches);
  const [openTag, setOpenTag] = useState<string | null>(null);
  const [brainOpen, setBrainOpen] = useState(false);
  const [brainTask, setBrainTask] = useState<BrainTask>('upload');
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const brain = useBrainConnection();
  const showBrain = (task: BrainTask) => { setBrainTask(task); setBrainOpen(true); };
  const fileInput = useRef<HTMLInputElement>(null);
  const binaryInput = useRef<HTMLInputElement>(null);
  /** Counts programs opened or started, so a slow file or Brain read cannot replace a newer choice. */
  const opening = useRef(0);
  const downloading = useRef(0);
  const editField = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

  useFitToPage();
  // The side panels stick just below the block at the top, whose height changes with errors.
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const measure = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--head', `${head.current!.offsetHeight}px`);
    });
    measure.observe(head.current!);
    return () => measure.disconnect();
  }, []);

  const compiled = useMemo(() => compileProject(project), [project]);
  const problems = useMemo(() => {
    const found = new Map<number, string[]>();
    if (!compiled.ok) for (const { message: problem, sourceId } of compiled.diagnostics) {
      if (sourceId !== undefined) found.set(sourceId, [...(found.get(sourceId) ?? []), problem]);
    }
    return found;
  }, [compiled]);
  const warnings = useMemo(() => {
    const found = new Map<number, string[]>();
    for (const { message, sourceId } of compiled.warnings) {
      if (sourceId !== undefined) found.set(sourceId, [...(found.get(sourceId) ?? []), message]);
    }
    return found;
  }, [compiled]);
  // Only tags on the ladder need a port, including while the ladder is unfinished. A compiled program also carries
  // unused tags whose setup is finished, and its bindings must match its tags exactly.
  const uses = useMemo(() => tagUses(project), [project]);
  const mapped = compiled.ok ? compiled.hardwareTags : hardwareTags(project.tags.filter(tag => uses.has(tag.name)));
  const validation = validateAssignments(mapped, project.hardware, project.tags.map(tag => tag.name), notBits(project.tags),
    integerTags(project.tags));
  const unready = mapped.filter(({ name }) => Object.keys(validation.errors[name]).length).map(({ name }) => name);
  const bound = compiled.ok && validation.ok ? bindHardware(compiled.program, validation.hardware) : null;
  // The diagram is stored beside the program, so both have to fit.
  const ready = bound?.ok && fitsSlot(programJson(bound.program), text) ? bound.program : null;

  const change = (edit: (project: Project, sel: Selection) => Edit | Project, merge?: string) => {
    setError('');
    dispatch({ type: 'edit', change: edit, merge });
  };
  /** Changes that are in no file would be lost by replacing the program, so ask first. */
  const [discarding, setDiscarding] = useState<{ action: string; go: () => void } | null>(null);
  function unlessUnsaved(action: string, go: () => void) {
    if (unsaved) setDiscarding({ action, go });
    else go();
  }
  function replace(next: Project, what: string) {
    ++opening.current;
    change(() => ({ project: next, sel: next.rungs.length ? { rung: 0, trail: [] } : null }));
    setOpenTag(null);
    setNotice({ text: what });
  }

  // A draft this editor cannot read, perhaps from a newer one, stays in place until the student changes something.
  const unreadKept = useRef(draft.unreadable === null ? null : text);
  // Counts discards of the unreadable draft, so autosave tries again once one frees its place.
  const [freed, setFreed] = useState(0);
  useEffect(() => {
    if (held) return;
    if (unreadKept.current !== null) {
      if (text === unreadKept.current) return;
      unreadKept.current = null;
    }
    if (key === null) { setAutosave('failed'); return; }
    try { storeDraft(localStorage, key, text, unsaved); setAutosave('saved'); } catch { setAutosave('failed'); return; }
    // A set-aside draft, or a closed tab's, of the ladder now kept here adds nothing, so it goes.
    const prune = async (list: Kept[], set: (change: (list: Kept[]) => Kept[]) => void) => {
      // Only while this tab's draft still holds the ladder: a later autosave may have replaced it.
      const left = new Set((await pruneKept(localStorage, locks, list, [text], { key, text })).map(item => item.key));
      if (left.size !== list.length) set(current => current.filter(item => left.has(item.key) || !list.includes(item)));
    };
    void prune(keptAside.current, setSetAside).catch(() => { /* It stays listed, to discard by hand. */ });
    void prune(keptOthers.current, setOthers).catch(() => { /* It stays listed, to discard by hand. */ });
  }, [text, unsaved, held, freed]);
  /**
   * Remove the unreadable draft itself, while it is still the one this editor read, and let autosave resume. False
   * when another tab has put a different draft there: autosave stays held, so it cannot replace that one unkept.
   */
  function dropUnreadable() {
    const stored = key === null ? null : localStorage.getItem(key);
    if (stored !== null && stored !== unreadable) return false;
    if (stored !== null && key !== null) discardDraft(localStorage, key);
    unreadKept.current = null;
    setUnreadable(null);
    setFreed(count => count + 1);
    return true;
  }
  const replacedElsewhere = 'Another tab has put a different draft in this browser, so this tab is not keeping a draft. Reload to see it, or use Save to keep your work.';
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
  const latestSave = useRef(saveFile);
  useLayoutEffect(() => { latestSave.current = saveFile; });
  // The program now, so a file read or Brain download cannot replace edits made while it ran:
  // the question about unsaved changes came before them.
  const current = useRef({ text, unsaved });
  useLayoutEffect(() => { current.current = { text, unsaved }; });
  const editedSince = (start: string) => current.current.unsaved && current.current.text !== start;
  const downloadFrom = useRef('');
  /** Save from the keyboard. Name fields apply when left, so leave the focused one first, as choosing Save from the menu does. */
  function saveFromKeyboard() {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      flushSync(() => field.blur());
      field.focus();
    }
    // Applying the field rendered again, so this render's program may be out of date.
    latestSave.current();
  }
  async function exportBinary() {
    if (!ready) return;
    setError('');
    const name = `${fileName(project.name)}.bin`;
    try {
      save(new Blob([await buildV5Binary(programJson(ready), text)], { type: 'application/octet-stream' }), name);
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
    const request = ++opening.current;
    const start = current.current.text;
    const binary = isV5Binary(file);
    if (!binary && file.size > projectLimits.bytes) { setError('The project exceeds the 1 MiB file limit.'); return; }
    let text: string | null;
    try {
      text = binary ? (await readV5File(file)).project : decodeUtf8(new Uint8Array(await file.arrayBuffer()), file.name);
    } catch (cause) {
      if (request !== opening.current) return;
      setError(binary || cause instanceof NotUtf8Error ? `Could not open ${file.name}. ${cause instanceof Error ? cause.message : ''}` : `Could not read ${file.name}. Try again.`);
      return;
    }
    if (request !== opening.current) return;
    if (text === null) {
      setError(`${file.name} has no ladder diagram, so it cannot be opened here.`);
      return;
    }
    const opened = openProject(text);
    if (!opened.ok) { setError(`Could not open ${file.name}. ${opened.message}`); return; }
    if (editedSince(start)) {
      setError(`${file.name} was not opened, because the ladder changed while it was being read. Save your changes, or open it again to replace them.`);
      return;
    }
    replace(opened.project, `Opened ${file.name}.`);
    setSavedText(saveProject(opened.project));
  }

  /** Copy a link that carries the whole program, hardware setup included, as Save would write it. */
  async function copyLink() {
    setError('');
    const link = encodeShare(text).then(code => `${location.origin}${location.pathname}#${code}`);
    try {
      // A pending item keeps the press that asked for it, which Safari needs to allow the copy.
      if (typeof ClipboardItem === 'undefined') await navigator.clipboard.writeText(await link);
      else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then(url => new Blob([url], { type: 'text/plain' })) })]);
      const { length } = await link;
      setNotice({ text: length > longLink ?
        `Copied a link to this program. At ${length.toLocaleString('en-US')} characters, some places may cut it short; Save makes a file to share instead.` :
        'Copied a link to this program. Anyone with the link can open a copy of it.' });
    } catch { setError('The link could not be copied. Try again, or use Save to share a file.'); }
  }
  /** A program from a share link, checked and confirmed like a file being opened. */
  async function openLink(fragment: string) {
    const request = ++opening.current;
    const start = current.current.text;
    const shared = await decodeShare(fragment);
    if (!shared || request !== opening.current) return;
    if (!shared.ok) { setError(`Could not open the link. ${shared.message}`); return; }
    const opened = openProject(shared.text);
    if (!opened.ok) { setError(`Could not open the link. ${opened.message}`); return; }
    if (editedSince(start)) {
      setError('The program in the link was not opened, because the ladder changed while it was being read. Open the link again to replace your changes.');
      return;
    }
    replace(opened.project, `Opened ${opened.project.name === untitled ? 'the program' : opened.project.name} from a link.`);
    // The link holds it, as a file would.
    setSavedText(saveProject(opened.project));
  }
  /**
   * Take a share link from the address, on arrival or when it changes. It is taken off the address at once, so a
   * reload keeps later edits and the address does not pass for where the work is kept.
   */
  function takeLink() {
    const fragment = location.hash;
    if (!/^#p\d+=/.test(fragment)) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    unlessUnsaved('Opening a link', () => void openLink(fragment));
  }
  const latestTake = useRef(takeLink);
  useLayoutEffect(() => { latestTake.current = takeLink; });
  useEffect(() => {
    latestTake.current();
    // A link can arrive while a name or description is still being typed. Apply that first, as Save from the
    // keyboard does, so the question about unsaved changes counts it.
    const take = () => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) flushSync(() => field.blur());
      latestTake.current();
    };
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return;
      const letter = event.key.toLowerCase();
      // Only text fields have their own undo; a radio, checkbox, or button leaves it to the editor.
      const typing = (event.target instanceof HTMLInputElement && !noTyping.has(event.target.type)) || event.target instanceof HTMLTextAreaElement;
      if (letter === 's') { event.preventDefault(); saveFromKeyboard(); }
      else if (!typing && (letter === 'y' || (letter === 'z' && event.shiftKey))) { event.preventDefault(); dispatch({ type: 'redo' }); }
      else if (!typing && letter === 'z') { event.preventDefault(); dispatch({ type: 'undo' }); }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const problemCount = compiled.ok ? 0 : compiled.diagnostics.length;
  /** Select a ladder item and bring it into view. */
  function goTo(at: LadderSel) {
    dispatch({ type: 'select', sel: at });
    setTimeout(() => {
      const item = document.querySelector<HTMLElement>(`[data-stop="${at.rung}/${at.trail.join('.')}"]`) ??
        document.querySelector<HTMLElement>(`[data-stop="${at.rung}/"]`);
      item?.scrollIntoView({ block: 'center', inline: 'nearest' });
      item?.focus({ preventScroll: true });
    }, 0);
  }
  function addRung() {
    const at = sel ? sel.rung + 1 : project.rungs.length;
    change(insertRung);
    setTimeout(() => document.querySelector(`[data-stop="${at}/"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 0);
  }
  /** Open a tag in the tag list at its first field that needs attention. */
  function goToTag(name: string) {
    setTagsOpen(true);
    setOpenTag(name);
    setTimeout(() => {
      // Only the setup's fields: a name being retyped may be invalid too, but it is not what this goes to.
      const setup = document.querySelector<HTMLElement>('.tag-sidebar .tag-body .assignment');
      (setup?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? setup?.querySelector<HTMLElement>('select'))?.focus();
    }, 0);
  }
  const listed = (warning: boolean) => ({ message, sourceId }: { message: string; sourceId?: number }) => {
    const at = sourceId === undefined ? null : locate(project, sourceId);
    return at ? { text: `Rung ${at.rung + 1}: ${message}`, warning, onGo: () => goTo(at) } : { text: message, warning };
  };
  // Errors first, then warnings.
  const ladderProblems = [...(compiled.ok ? [] : compiled.diagnostics.map(listed(false))), ...compiled.warnings.map(listed(true))];
  const warningCount = compiled.warnings.length;
  const warned = warningCount ? `${warningCount} ${warningCount === 1 ? 'warning' : 'warnings'}` : '';
  const tagProblems = unready.map(name => ({ text: `Set up ${name}`, onGo: () => goToTag(name) }));
  const uploadBlocked = problemCount ? 'Fix the ladder problems first' : unready.length ? 'Set up the tags first' :
    ready ? undefined : 'The program is too large';
  const noErrors = warned ? `No errors, ${warned}.` : 'No errors.';
  const status = problemCount ? `${problemCount} ${problemCount === 1 ? 'problem' : 'problems'} to fix${warned ? `, ${warned}` : ''}` :
    // One name, or a count: the names are in the problem list, and a long status would crowd out the side panels.
    unready.length ? `${noErrors} Next, set up ${unready.length === 1 ? unready[0] : `${unready.length} tags`}.` :
    ready ? `${noErrors} Ready to upload.` : `${noErrors.slice(0, -1)}, but the program and its comments are too large to upload.`;
  return <main className="editor">
    <header>
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}plc-brain.svg`} width="40" height="40" alt="" />
        <h1>VEX PLC Ladder Editor</h1>
      </div>
    </header>

    <div className="print-only printed-title">
      <img src={`${import.meta.env.BASE_URL}plc-brain.svg`} width="40" height="40" alt="" />
      <div>
        <h1>{project.name}</h1>
        {project.description && <p className="printed-description">{project.description}</p>}
      </div>
    </div>
    <div className="panel">
      <div ref={head} className="panel-head">
        <section aria-labelledby="program-title">
          <h2 id="program-title" className="visually-hidden">Program</h2>
          <div className="file-bar">
            <ProgramMenu groups={[
              { label: 'File', items: [
                { label: 'New', icon: 'new', onSelect: () => unlessUnsaved('Starting a new program', () => replace(blankProject(), 'Started a new program.')) },
                { label: 'Open', icon: 'open', onSelect: () => unlessUnsaved('Opening a file', () => fileInput.current!.click()) },
                { label: 'Load example', icon: 'example', onSelect: () => unlessUnsaved('Loading an example', () => setExamplesOpen(true)) },
                { label: 'Save', icon: 'save', shortcut: saveShortcut, onSelect: saveFile },
                { label: 'Copy link', icon: 'link', onSelect: () => void copyLink() },
              ] },
              { label: 'View', items: [
                { label: 'View structured text', icon: 'text', blocked: problemCount ? 'Fix the ladder problems first' : undefined, onSelect: () => setTextOpen(true) },
              ] },
              { label: 'Brain', items: [
                { label: 'Upload to Brain', icon: 'upload', blocked: uploadBlocked, onSelect: () => showBrain('upload') },
                { label: 'Download from Brain', icon: 'download', onSelect: () => unlessUnsaved('Downloading from the Brain', () => showBrain('download')) },
                ...(brain.connected ? [{ label: 'Disconnect', icon: 'disconnect' as const, detail: `Connected: ${brain.connected}`,
                  blocked: brain.busy ? 'Wait for the transfer to finish' : undefined,
                  onSelect: () => { disconnectBrain(); setNotice({ text: `Disconnected from the ${brain.connected}.` }); } }] : []),
              ] },
              { label: 'VEX binary', items: [
                { label: 'Import VEX binary', icon: 'import', onSelect: () => unlessUnsaved('Importing a VEX binary', () => binaryInput.current!.click()) },
                { label: 'Export VEX binary', icon: 'export', blocked: uploadBlocked, onSelect: () => void exportBinary() },
              ] },
            ]} />
            <input ref={fileInput} type="file" hidden accept=".json,application/json" aria-label="Open a ladder project" onChange={chooseFile} />
            <input ref={binaryInput} type="file" hidden accept=".bin" aria-label="Import a VEX binary" onChange={chooseFile} />
            <div className="program-fields">
              <CommitField label="Program name" hideLabel placeholder="Program name" value={project.name === untitled ? '' : project.name} onCommit={entered => {
                const name = entered || untitled;
                const problem = tagNameProblem({ ...project, tags: [] }, name) && 'Use a program name of at most 128 bytes.';
                if (!problem) change(current => ({ ...current, name }));
                return problem || null;
              }} />
              <CommitField label="Program Description" hideLabel placeholder="Program Description" value={project.description ?? ''}
                onCommit={entered => {
                  // The project file's limit, so the field never keeps text the project refused.
                  if (new TextEncoder().encode(entered).length > projectLimits.commentBytes) {
                    return `Use a description of at most ${projectLimits.commentBytes} bytes.`;
                  }
                  change(current => setDescription(current, entered));
                  return null;
                }} />
            </div>
            <StatusBar status={status} problems={[...ladderProblems, ...tagProblems]} />
          </div>
          {shared && <p className="note">This browser cannot keep each tab's draft apart. With the editor open in more than one tab,
            {' '}the draft holds whichever tab changed last, so use Save to keep your work.</p>}
          <p className="note file-status" role="status">{held ? 'This browser is not keeping a draft of your changes until the one it could not open is discarded. Use Save to keep your work.' :
            autosave === 'failed' && 'This browser could not keep a draft. Use Save to keep your work.'}</p>
          {(error || state.refused) && <p role="alert" className="error">{error || `That change was not made. ${state.refused}`}</p>}
          {/* A draft that was set aside is in the list below, which says why and offers it. Only one with no room to be set
              aside needs its own notice. */}
          {held && <p role="alert" className="error">The draft saved in this browser could not be opened.
            {' '}There is no room to set it aside, so it stays in place until you discard it.{' '}
            <button type="button" className="secondary" onClick={() => save(new Blob([unreadable], { type: 'application/json' }), 'unreadable-draft.json')}>Download it</button>
            {' '}<button type="button" className="secondary" onClick={() => setDiscardingUnreadable(true)}>Discard it</button></p>}
          {setAside.length > 0 && <KeptList id="set-aside-title" title="Drafts set aside" kept={setAside}
            note={<>An editor could not open {setAside.length === 1 ? 'this draft' : 'these drafts'}, perhaps after the site changed version.
              {' '}{setAside.length === 1 ? 'It stays' : 'They stay'} in this browser until you discard {setAside.length === 1 ? 'it' : 'them'}.</>}
            label={kept => `${kept.project?.name ?? 'Draft'}, kept ${new Date(kept.keptAt!).toLocaleString()}`} file="set-aside-draft.json"
            onOpen={kept => unlessUnsaved('Opening a set-aside draft', () => replace(kept.project!, `Opened the set-aside draft ${kept.project!.name}.`))}
            onDiscard={kept => setDiscardingKept({ kept, other: false })} />}
          {others.length > 0 && <KeptList id="other-drafts-title" title="Other drafts in this browser" kept={others}
            note={<>{others.length === 1 ? 'This draft is from a closed browser tab' : 'These drafts are from closed browser tabs'}</>}
            label={kept => `${kept.project?.name ?? 'Draft'}${kept.changed ? `, changed ${new Date(kept.changed).toLocaleString()}` : ''}`} file="draft.json"
            onOpen={kept => unlessUnsaved('Opening another draft', () => replace(kept.project!, `Opened the draft ${kept.project!.name}.`))}
            onDiscard={shared ? undefined : kept => setDiscardingKept({ kept, other: true })} />}
        </section>
        <div className="edit-bar">
          <div className="toolbar" role="group" aria-label="Add to ladder">
            <button type="button" className="secondary" title="Add a rung below the selected one, or at the end" onClick={addRung}>
              <svg className="leaf-symbol" viewBox="0 0 64 32" width="64" height="32" aria-hidden="true"><path d="M4 2V30M60 2V30M4 16H14M50 16H60M32 9V23M25 16H39" /></svg>Add rung</button>
            {([[leafGroups[0], contactType, setContactType], [leafGroups[1], compareType, setCompareType]] as const).map(
              ([{ label, types }, current, choose]) => <AddSplit key={label} kind="contact" label={label} types={types as readonly ContactType[]} current={current}
                onAdd={type => change((project, at) => insertContact(project, at, type))}
                onChoose={type => { choose(type); change((project, at) => insertContact(project, at, type)); }} />)}
            {([[leafGroups[2], coilType, setCoilType], [leafGroups[3], mathType, setMathType],
              [leafGroups[4], blockType, setBlockType]] as const).map(([{ label, types }, current, choose]) =>
              <AddSplit key={label} kind="coil" label={label} types={types as readonly CoilType[]} current={current}
                onAdd={type => change((project, at) => insertCoil(project, at, '', type))}
                onChoose={type => { choose(type); change((project, at) => insertCoil(project, at, '', type)); }} />)}
            <button type="button" className="secondary" disabled={!canBranch(project, sel)} title="Select an element, then add a path in parallel with it"
              onClick={() => change(branchSelected)}>
              <svg className="leaf-symbol" viewBox="0 0 64 32" width="64" height="32" aria-hidden="true"><path d="M0 8H64M14 8V26H50V8" /></svg>Branch</button>
          </div>
          <div className="button-row">
            <button type="button" className="secondary" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })}>Undo</button>
            <button type="button" className="secondary" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })}>Redo</button>
          </div>
        </div>
      </div>
      <div id="ladder-panel">
        <h2 className="visually-hidden">Ladder</h2>
        <div className={`workspace${tagsOpen ? '' : ' tags-closed'}`}>
          <TagSidebar project={project} open={tagsOpen} expanded={openTag} unready={unready} onToggle={() => setTagsOpen(!tagsOpen)}
            onExpand={setOpenTag} onChange={change} />
          <div className="canvas-column">
            <LadderCanvas project={project} sel={sel} problems={problems} warnings={warnings} onSelect={next => dispatch({ type: 'select', sel: next })}
              onChange={edit => change(edit)} onMove={(from, slot) => change(current => moveTo(current, from, slot))}
              onResize={(branch, side, by) => change(current => resize(current, branch, side, by))}
              onEdit={() => setTimeout(() => editField.current?.focus(), 0)} />
            {!project.rungs.length && <p className="note">This program has no rungs. Add one to start.</p>}
          </div>
          <aside aria-label="Selected item"><Inspector project={project} sel={sel} problems={problems} warnings={warnings} editField={editField} onChange={change} /></aside>
        </div>
      </div>
    </div>
    <PrintedTags project={project} />

    <ExamplesDialog open={examplesOpen} onClose={() => setExamplesOpen(false)}
      onLoad={(example, name) => { setExamplesOpen(false); replace(example, `Loaded the example ${name}.`); }} />
    <StructuredTextDialog open={textOpen} onClose={() => setTextOpen(false)} project={project} />
    <BrainPanel open={brainOpen} task={brainTask} onClose={() => setBrainOpen(false)} program={ready} project={text}
      description={project.description ?? ''}
      onReadStart={() => { downloading.current = ++opening.current; downloadFrom.current = current.current.text; }}
      onRead={({ project: stored }, slot) => {
        if (downloading.current !== opening.current) {
          // Closing the panel does not stop the download, so say what became of it outside the panel too.
          const message = `The program from slot ${slot} was not opened, because you chose another one while it was downloading.`;
          setNotice({ text: message });
          return message;
        }
        if (editedSince(downloadFrom.current)) {
          const message = `The program from slot ${slot} was not opened, because the ladder changed while it was downloading. ` +
            'Save your changes, or download it again to replace them.';
          setNotice({ text: message });
          return message;
        }
        if (!stored) throw new Error('This slot has no ladder diagram, so it cannot be opened here.');
        const opened = openProject(stored);
        if (!opened.ok) throw new Error(opened.message);
        replace(opened.project, `Downloaded the program from slot ${slot}.`);
        setSavedText(saveProject(opened.project));
        setBrainOpen(false);
        return '';
      }} />
    <ConfirmDialog open={discarding !== null} title="Discard unsaved changes?" confirm="Discard changes"
      onCancel={() => setDiscarding(null)} onConfirm={() => { const { go } = discarding!; setDiscarding(null); go(); }}>
      {discarding?.action} replaces {project.name === untitled ? 'this program' : project.name}, which has changes that are not in a file.
      To keep them, cancel and use Save.</ConfirmDialog>
    <ConfirmDialog open={discardingKept !== null} title={discardingKept?.other ? 'Discard the draft?' : 'Discard the set-aside draft?'} confirm="Discard draft"
      onCancel={() => setDiscardingKept(null)} onConfirm={async () => {
        const { kept, other } = discardingKept!;
        setDiscardingKept(null);
        setError('');
        const drop = (list: Kept[]) => list.filter(item => item.key !== kept.key);
        try {
          if (!await discardKept(localStorage, locks, kept)) {
            if (!other) {
              setSetAside(listSetAside(localStorage, base));
              setError('That draft changed in another tab, so it was not discarded. The list now shows what this browser keeps.');
              return;
            }
            // A tab took it up since it was listed: changed and closed again, it stays listed as it is now.
            const now = await rereadKept(localStorage, locks, kept);
            setOthers(list => now ? list.map(item => item.key === kept.key ? now : item) : drop(list));
            setError(now ? 'That draft changed in another tab, so it was not discarded. Its row now shows it as it is.' :
              'That draft is open in another tab, so it was not discarded.');
            return;
          }
          if (other) { setOthers(drop); return; }
          // The copy of the draft this editor could not open. An edit here may not have replaced that draft, if
          // autosave failed: what the store holds decides. Once it is replaced, its notice has nothing left to point to.
          if (kept.text === unreadable) {
            if (key !== null && localStorage.getItem(key) === unreadable) dropUnreadable();
            else if (!held) setUnreadable(null);
          }
        } catch { setError('The draft could not be discarded. Try again.'); return; }
        setSetAside(drop);
      }}>
      This removes it from this browser. Download it first to keep a copy.</ConfirmDialog>
    <ConfirmDialog open={discardingUnreadable} title="Discard the draft that could not be opened?" confirm="Discard draft"
      onCancel={() => setDiscardingUnreadable(false)} onConfirm={() => {
        setDiscardingUnreadable(false);
        setError('');
        try { if (!dropUnreadable()) setError(replacedElsewhere); } catch { setError('The draft could not be discarded. Try again.'); }
      }}>
      This removes it from this browser, and the editor keeps a draft of your changes again. Download it first to keep a copy.</ConfirmDialog>
    <Toast notice={notice} onDone={dismiss} />
    <footer>Perry High CS · <a href={`${import.meta.env.BASE_URL}third-party-notices.txt`}>Third-party notices</a></footer>
  </main>;
}

/** Drafts kept in this browser beside this tab's own, each to open, download, or discard. */
function KeptList({ id, title, note, kept, label, file, onOpen, onDiscard }: {
  id: string; title: string; note: ReactNode; kept: Kept[]; label: (kept: Kept) => string; file: string;
  // Without onDiscard, as without locks, nothing here can be discarded.
  onOpen: (kept: Kept) => void; onDiscard?: (kept: Kept) => void;
}) {
  return <section className="set-aside" aria-labelledby={id}>
    <h3 id={id}>{title}</h3>
    <p className="note">{note}</p>
    <ul>
      {kept.map(item => {
        const name = label(item);
        return <li key={item.key}>
          <span>{name}</span>
          {item.project && <button type="button" className="secondary" aria-label={`Open ${name}`} onClick={() => onOpen(item)}>Open</button>}
          <button type="button" className="secondary" aria-label={`Download ${name}`}
            onClick={() => save(new Blob([item.text], { type: 'application/json' }), file)}>Download</button>
          {onDiscard && <button type="button" className="secondary" aria-label={`Discard ${name}`} onClick={() => onDiscard(item)}>Discard</button>}
        </li>;
      })}
    </ul>
  </section>;
}
