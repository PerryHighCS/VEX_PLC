import { useEffect } from 'react';
import type { AssignmentDraft } from '../hardware/types';
import { hardwareTags } from '../project/file';
import type { Project } from '../project/types';
import { deviceNames, hardwareErrors, kindNames } from './Tags';
import { kindOf, tagUses } from './edit';

/** Room for a rung between the rails on A4, the narrower common paper, with the margins in editor.css. */
const rungWidth = 650;

/** Shrink only the rungs that are wider than the page, just before the browser prints. */
export function useFitToPage() {
  useEffect(() => {
    function fit() {
      const panel = document.getElementById('ladder-panel')!;
      const ladder = panel.querySelector('.ladder')!;
      const { hidden } = panel;
      panel.hidden = false; // Nothing has a size while the Tags tab is showing.
      ladder.classList.add('is-measuring');
      const lines = [...ladder.querySelectorAll<HTMLElement>('.rung-line')];
      const sizes = lines.map(line => line.firstElementChild!.getBoundingClientRect());
      ladder.classList.remove('is-measuring');
      panel.hidden = hidden;
      lines.forEach((line, index) => {
        line.style.setProperty('--fit', String(Math.min(1, rungWidth / sizes[index].width)));
        line.style.setProperty('--tall', `${sizes[index].height}px`);
      });
    }
    window.addEventListener('beforeprint', fit);
    return () => window.removeEventListener('beforeprint', fit);
  }, []);
}

const direction = (draft: AssignmentDraft) => draft.direction === 'tag' ? `reverse while ${draft.directionTag || '(no tag)'} is ON` : draft.direction;
const stopping = (draft: AssignmentDraft) => draft.stopMode === 'tag' ? `brake while ${draft.stopTag || '(no tag)'} is ON, else coast` : draft.stopMode;
function settings(draft: AssignmentDraft): string {
  switch (draft.device) {
    case 'motor': return `: ${draft.mode === 'run' ? `run ${direction(draft)}` : `go to ${draft.targetPositionDeg}°`} at ${draft.velocityPct}%, ${stopping(draft)} when OFF`;
    case 'threeWireMotor': return `: run ${direction(draft)} at ${draft.velocityPct}%`;
    case 'servo': return `: ${draft.onPositionPct}% when ON, ${draft.offPositionPct}% when OFF`;
    default: return '';
  }
}

/** The tags as plain text. The table on screen is made of controls, which print poorly and cut off long text. */
export function PrintedTags({ project }: { project: Project }) {
  const uses = tagUses(project);
  const errorsFor = hardwareErrors(project);
  function device(name: string) {
    const own = project.tags.find(item => item.name === name);
    if (own?.type === 'int') return `Starts at ${own.initial ?? 0}`;
    const [tag] = hardwareTags(project.tags.filter(item => item.name === name));
    if (!tag) return 'None needed';
    const draft = project.hardware[name];
    if (!draft.device || !draft.port) return 'Not set up';
    const place = `${deviceNames[draft.device]}, port ${draft.port}`;
    return Object.keys(errorsFor(tag)).length ? `${place} (needs attention)` : place + settings(draft);
  }
  if (!project.tags.length) return null;
  return <section className="print-only printed-tags">
    <h2>Tags</h2>
    <table>
      <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Device and port</th><th scope="col">Comment</th><th scope="col">Uses</th></tr></thead>
      <tbody>{project.tags.map(tag => ({ ...tag, kind: kindOf(tag) })).map(({ name, kind, comment }) => <tr key={name}>
        <th scope="row">{name}</th><td>{kindNames[kind]}</td><td>{device(name)}</td><td>{comment}</td><td>{uses.get(name) ?? 0}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}
