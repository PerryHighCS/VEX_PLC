import { useEffect } from 'react';
import { numberSettings, portOf, type NumberField } from '../hardware/assignments';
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
      const ladder = document.querySelector('#ladder-panel .ladder')!;
      ladder.classList.add('is-measuring');
      const lines = [...ladder.querySelectorAll<HTMLElement>('.rung-line')];
      const sizes = lines.map(line => line.firstElementChild!.getBoundingClientRect());
      ladder.classList.remove('is-measuring');
      lines.forEach((line, index) => {
        line.style.setProperty('--fit', String(Math.min(1, rungWidth / sizes[index].width)));
        line.style.setProperty('--tall', `${sizes[index].height}px`);
      });
    }
    window.addEventListener('beforeprint', fit);
    return () => window.removeEventListener('beforeprint', fit);
  }, []);
}

/** A number setting as typed, or the integer tag that sets it. */
const number = (draft: AssignmentDraft, field: NumberField, unit: string) => {
  const setting = numberSettings.find(item => item.field === field)!;
  return draft[setting.source] === 'tag' ? `the value of ${draft[setting.tag] || '(no tag)'}${unit}` : `${draft[field]}${unit}`;
};
const direction = (draft: AssignmentDraft) => draft.direction === 'tag' ? `reverse while ${draft.directionTag || '(no tag)'} is ON` : draft.direction;
const stopping = (draft: AssignmentDraft) => draft.stopMode === 'tag' ? `brake while ${draft.stopTag || '(no tag)'} is ON, else coast` : draft.stopMode;
function settings(draft: AssignmentDraft): string {
  switch (draft.device) {
    case 'motor': return `: ${draft.mode === 'run' ? `run ${direction(draft)}` : `go to ${number(draft, 'targetPositionDeg', '°')}`} at ${number(draft, 'velocityPct', '%')}, ${stopping(draft)} when OFF`;
    case 'threeWireMotor': return `: run ${direction(draft)} at ${number(draft, 'velocityPct', '%')}`;
    case 'servo': return `: ${number(draft, 'onPositionPct', '%')} when ON, ${number(draft, 'offPositionPct', '%')} when OFF`;
    case 'opticalBrightness': case 'opticalHue': return draft.light === 'tag' ? `: light on while ${draft.lightTag} is ON` : `: light ${draft.light}`;
    default: return '';
  }
}

export const notSetUp = 'Not set up';
/** Says each tag's device, port, and settings in words, or an integer tag's start value. */
export function tagSetups(project: Project) {
  const errorsFor = hardwareErrors(project);
  return (name: string) => {
    const own = project.tags.find(item => item.name === name);
    // An analog input has a sensor and port, like the other physical tags, below.
    if (own?.type === 'int' && own.role === 'internal') return `Starts at ${own.initial ?? 0}`;
    const [tag] = hardwareTags(project.tags.filter(item => item.name === name));
    if (!tag) return 'None needed';
    const draft = project.hardware[name];
    const port = portOf(draft, project.hardware);
    if (!draft.device || !port) return notSetUp;
    const place = `${deviceNames[draft.device]}${draft.motorTag ? ` of ${draft.motorTag}` : ''}, port ${port}`;
    return Object.keys(errorsFor(tag)).length ? `${place} (needs attention)` : place + settings(draft);
  };
}

/** The tags as plain text. The table on screen is made of controls, which print poorly and cut off long text. */
export function PrintedTags({ project }: { project: Project }) {
  const uses = tagUses(project);
  const device = tagSetups(project);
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
