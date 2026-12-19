import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { classNames } from '../compiler/ladder';
import { tagClass, type Project, type ProjectTag, type TagClass } from '../project/types';
import { kindOf, kindsOf, tagNameProblem, type TagKind } from './edit';
import { kindNames } from './Tags';

type Option = { name: string; role: TagKind; isNew: boolean };

const words: Record<TagClass, string> = { bit: 'bit', int: 'integer', timer: 'timer', counter: 'counter' };
/** The classes of tag the kinds allow, said as one phrase: "a bit", or "an integer, timer, or counter tag". */
function needed(kinds: readonly TagKind[]): string {
  const classes = (['bit', 'int', 'timer', 'counter'] as const).filter(type => kindsOf([type]).some(kind => kinds.includes(kind)));
  if (classes.length === 1 && classes[0] === 'bit') return 'a bit';
  const list = classes.map(type => words[type]);
  const joined = list.length < 3 ? list.join(' or ') : `${list.slice(0, -1).join(', ')}, or ${list[list.length - 1]}`;
  return `${list[0] === 'integer' ? 'an' : 'a'} ${joined} tag`;
}
/** Why a tag of one kind cannot go where only others can. */
function wrongKind(tag: ProjectTag, kinds: readonly TagKind[]): string {
  const type = tagClass(tag);
  const bits = kinds.some(kind => kind === 'output' || kind === 'internal');
  if (type === 'bit' && bits) return `${tag.name} is an input, so a coil cannot use it.`;
  if (type === 'int' && bits) return `${tag.name} is an integer tag. Test it with a compare contact, or set it with a Move coil.`;
  return `${tag.name} is ${classNames[type]}. This needs ${needed(kinds)}.`;
}

/** One field that finds an existing tag or creates the one typed. */
export default function TagPicker({ project, value, kinds, label = 'Tag', hideLabel = false, inputRef, onPick, onCreate }: {
  project: Project;
  value: string;
  /** Kinds of tag this element can use. The first is offered first for a new tag. */
  kinds: TagKind[];
  label?: string;
  /** Keep the label for screen readers only, where something nearby already shows it. */
  hideLabel?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onPick: (name: string) => void;
  onCreate: (name: string, kind: TagKind) => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  /** What has been typed, or null while the field shows the element's own tag. */
  const [typed, setTyped] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const name = (typed ?? '').trim();
  const usable = project.tags.filter(tag => kinds.includes(kindOf(tag)));
  const taken = project.tags.find(tag => tag.name === name);
  const problem = !name || taken ? null : tagNameProblem(project, name);
  const wrongType = taken && !kinds.includes(kindOf(taken)) ? wrongKind(taken, kinds) : null;
  // An exact match goes first, so Enter uses the tag that was typed.
  const options: Option[] = [
    ...usable.filter(tag => tag.name.toLowerCase().includes(name.toLowerCase()))
      .sort((a, b) => Number(b.name === name) - Number(a.name === name)).map(tag => ({ name: tag.name, role: kindOf(tag), isNew: false })),
    ...(name && !taken && !problem ? kinds.map(role => ({ name, role, isNew: true })) : []),
  ];
  const shown = open && options.length > 0;

  useEffect(() => {
    if (shown) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [shown, active]);

  function show() {
    if (open) return;
    setOpen(true);
    setActive(options.findIndex(option => option.name === value));
  }
  function close() { setOpen(false); setTyped(null); setActive(-1); }
  function pick(option: Option) {
    if (option.isNew) onCreate(option.name, option.role);
    else if (option.name !== value) onPick(option.name);
    close();
  }
  function leave() {
    // Leaving never creates a tag, but a complete name still counts as a choice.
    const exact = options.find(option => !option.isNew && option.name === name);
    if (exact) pick(exact); else close();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      if (options.length) setActive(active < 0 ? (by > 0 ? 0 : options.length - 1) : (active + by + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown && options[active]) pick(options[active]);
      else show();
    } else if (event.key === 'Escape' && (open || typed !== null)) {
      event.preventDefault();
      close();
    }
  }

  const message = problem ?? wrongType;
  return <div className="tag-picker">
    <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>{label}</label>
    <input id={id} ref={inputRef} role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={`${id}-list`}
      aria-activedescendant={shown && options[active] ? `${id}-${active}` : undefined}
      aria-invalid={Boolean(message)} aria-describedby={message ? `${id}-error` : undefined}
      autoComplete="off" spellCheck={false} placeholder="Tag name" value={typed ?? value}
      onFocus={event => event.target.select()} onClick={show} onBlur={leave} onKeyDown={onKeyDown}
      onChange={event => { setTyped(event.target.value); setOpen(true); setActive(event.target.value.trim() ? 0 : -1); }} />
    <ul id={`${id}-list`} ref={list} role="listbox" aria-label={label === 'Tag' ? 'Tags' : `${label} tags`} hidden={!shown}>
      {options.map((option, index) => <li key={`${option.isNew}:${option.role}:${option.name}`} id={`${id}-${index}`} role="option"
        aria-selected={index === active} className={option.isNew ? 'is-new' : undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(option)}>
        {option.isNew ? <span>New {kindNames[option.role].toLowerCase()} “{option.name}”</span> :
          <><span>{option.name}</span> <small>{kindNames[option.role]}</small></>}
      </li>)}
    </ul>
    {message && <p id={`${id}-error`} role="alert" className="field-error">{message}</p>}
  </div>;
}
