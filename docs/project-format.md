# Ladder project format v1

Status: implemented in `web/src/project/` and used by the ladder editor for Save, Open, the browser draft, and Brain slots.

A project is the student's editable work: rungs, comments, tags, and hardware settings. The Brain never runs it. The [compiler](ir-v2.md) turns it into IR v2, and the two are stored side by side in a Brain slot.

```json
{
  "format": "vex-plc-project",
  "version": 1,
  "name": "Motor latch",
  "tags": [
    { "name": "Start", "role": "input", "comment": "Green button" },
    { "name": "Motor", "role": "output", "comment": "" }
  ],
  "rungs": [
    {
      "id": 1,
      "comment": "Hold the motor on",
      "elements": [
        { "type": "branch", "paths": [
          [{ "type": "no", "id": 2, "tag": "Start" }],
          [{ "type": "no", "id": 3, "tag": "Motor" }]
        ] },
        { "type": "coil", "id": 4, "tag": "Motor" }
      ]
    }
  ],
  "hardware": {}
}
```

## Fields

- `description`: optional. The student's note about the program, edited under the program name, at most 2048 UTF-8 bytes in the file. Saving leaves it out while it is empty, so editors from before it can still open the project. An upload writes it to the slot's `.ini` file as the program's description, which the Brain shows: at most 256 characters, with double quotes written as single ones and line breaks as spaces, because the `.ini` file cannot hold them. The Brain shows only about the first 47 characters, on two lines, so the examples' descriptions are short.
- `tags`: unique names with role `input`, `output`, or `internal`. Names follow the IR rules: at most 128 UTF-8 bytes of valid Unicode text, with no surrounding spaces. A tag is a bit unless it has `"type": "int"`: then it is an integer tag, which is `internal` and has a start value, `initial`, a whole number from -2,147,483,648 to 2,147,483,647. An integer tag with role `input` and no `initial` is an analog input: an analog sensor's reading, 0–100%, which nothing on the ladder may write. Editors from before 2026-12-19 refuse a project with an analog input. Bits have neither field, so a project without integer tags saves exactly as before them. A tag with `"type": "timer"` or `"type": "counter"` is a timer or counter: it must be `internal` and has no `initial`, since it starts at rest. In the editor's tag list, the type is Input, Analog input, Output, Internal bit, Integer, Timer, or Counter, and an integer's start value shows where a physical tag shows its device and port.

  ```json
  { "name": "Count", "role": "internal", "comment": "", "type": "int", "initial": 0 },
  { "name": "RunTime", "role": "internal", "comment": "", "type": "timer" }
  ```
- `rungs`: run top to bottom. `elements` is a series, left to right.
- Elements: contacts `no` (normally open), `nc` (normally closed), `rising` (rising edge, P), and `falling` (falling edge, N); compare contacts `eq`, `ne`, `gt`, `ge`, `lt`, and `le`; coils `coil`, `set`, `reset`, and `move`; math coils `add`, `sub`, `mul`, `div`, `mod`, and `abs`; timer coils `ton` (on-delay), `tof` (off-delay), and `tp` (pulse); counter coils `ctu` (count up) and `ctd` (count down); `res` (reset a timer or counter); or `branch` with two or more parallel `paths`. A compare contact is on while its `tag`, an integer tag, is equal, not equal, greater than, greater or equal, less than, or less or equal to its `value`. A compare's `tag` may also be a timer, for its elapsed milliseconds, or a counter, for its count. A `move` coil copies its `value` into its `tag`, an integer tag or a counter's count, while its rung is on. A timer coil runs its `tag`, a timer, with its rung as the input and its `value` as the preset in milliseconds; a counter coil counts its `tag`, a counter, each time its rung turns on, with its `value` as the preset; a `res` coil resets its `tag`, a timer or counter, while its rung is on. Their behavior is the IR's `TON`, `TOF`, `TP`, `CTU`, `CTD`, and `RES` ([IR v2](ir-v2.md#timers-and-counters)). Compares, `move`, and timer and counter coils have a `value`: a whole number in the integer range, or the name of an integer, timer, or counter tag, whose value it reads, `""` while unchosen; `res` has none. A JSON number is a number and a string is a tag, so a tag named `10` is still a tag. For example, `{ "type": "gt", "id": 5, "tag": "Count", "value": 10 }` draws with `Count` above its symbol and `> 10` below, and `{ "type": "move", "id": 6, "tag": "Count", "value": "Limit" }` with `Count` above and `from Limit` below; screen readers hear `Count > 10` and `Limit → Count`. A timer coil draws its preset below, as `1500 ms`, and a counter coil as `preset 3`. Editors from before 2026-12-19 refuse a project that uses a timer, counter, or `res` coil, or a timer or counter tag. Editors from before 2026-12-18 refuse a project that uses these types or an integer tag. Each path is another series. A branch that is the only element of another branch's path means the same as its paths placed in the outer branch; the editor merges it when it opens or edits the project, so parallel paths draw as one level. Editors from before 2026-12-17 refuse a project that uses the edge or set/reset types.
- `id`: a positive integer, unique across all rungs and elements. It stays with the element through edits and appears in diagnostics and in the IR. Branches have no ID; problems with a branch are reported on its rung.
- `hardware`: the mapping controls' values for input and output tags, kept as text. Missing entries get defaults. An analog input's `device` is `potentiometer`, `lightSensor`, or `lineTracker`, `""` until chosen, on a three-wire port. `direction` is `forward`, `reverse`, or `tag`; with `tag`, `directionTag` names the tag that reverses the motor while ON, and is otherwise `""`. A tag name, it may be up to 128 UTF-8 bytes, unlike the other fields' 64 characters. Likewise, `stopMode` is `coast`, `brake`, `hold`, or `tag`, and `stopTag` names the tag that makes a Smart Motor in run mode brake while ON instead of coast. A number setting may come from an integer tag the same way: `velocitySource`, `targetSource`, `onPositionSource`, and `offPositionSource` are each `number` or `tag`, and with `tag`, `velocityTag`, `targetTag`, `onPositionTag`, or `offPositionTag` names the integer tag. The typed number is kept, so switching back restores it. Renaming or deleting such a tag updates or clears it. Saving leaves out each of these later fields while it has its first value (`""` for a tag, `number` for a source), and reading puts them back. A project that uses none of them is saved exactly as before, so older editors can still open it, and opening a project saved before these fields existed does not make it any larger.

## Unfinished and invalid files

Save and Open accept unfinished work: blank tags, empty branches, empty rungs, and missing ports. The compiler reports each of these beside the affected element, and export stays disabled until they are fixed.

The editor checks every change against the same rules before accepting it, so a saved project or draft can always be opened again.

Each editor tab autosaves its own browser draft, under `vex-plc:ladder-draft:<site path>:tab:<id>`, with `…:unsaved` (whether it has changes not saved to a file; a draft without it counts as unsaved) and `…:changed` (when it was last stored). A tab keeps its id in session storage, so a reload keeps its draft (where the browser refuses session storage, every start is a new tab, and a tab that cannot choose a draft at all keeps none and says so), and holds a Web Lock named for the draft's key while it is open, so no two tabs write one draft. A new tab takes up the most recently changed draft that no open tab holds, checking once it holds the lock that the draft is still there, or starts a new one. A tab copied from another, which brings that tab's id, cannot take a draft its first tab holds, so it starts from a copy under a new id. Only a reload waits, up to 2 seconds, for the page before to let go of the lock; a tab opened any other way, as a duplicate is, does not wait. The copy counts as unsaved, since its text and unsaved mark cannot be read together while the first tab may change them, and the tab opens what it copied whatever the browser had room to store: a ladder it cannot open stays to download or discard, with autosave waiting. A draft stores its `…:changed` time before its text, and removes its old `…:unsaved` mark before the text too, so new text never keeps an old "saved" mark. If the browser refuses the text, the draft keeps its old text, counted as unsaved; if it takes the text but refuses the new mark, the new text stays, counted as unsaved; a new draft whose text is refused leaves no time behind, and marks left without a draft are removed when a tab starts. Drafts of closed tabs that hold only a blank program or an unchanged example are removed when a tab starts; the others are listed under **Other drafts in this browser** with **Open**, **Download**, and **Discard**, read again whenever the tab comes back into focus and every 5 seconds while it is visible, since a closed tab lets go of its lock a moment after it closes, leaving out any that hold the ladder this tab keeps, and one holding the same ladder as the draft just autosaved, as after **Open**, is removed while this tab's draft still holds that ladder. Without Web Locks every draft counts as free, so two tabs opened at once may share one, as all tabs did before 2026-12-19, and the editor says so; since an open tab's draft cannot then be told from a closed one, no tab's draft is removed, and the list offers Open and Download but no Discard. Drafts from editors before then, under `vex-plc:ladder-draft:<site path>` itself, are not read.

A draft this editor cannot read, such as one from a newer editor, stays in place, with an offer to download it, until the student changes something. It is also set aside under its own key (`vex-plc:ladder-draft:<site path>:set-aside:` followed by the time and a random part), which is never reused and no editor overwrites. The editor lists every set-aside draft with **Open** (when it can read it), **Download**, and **Discard**, which asks first; nothing else removes one, except that a set-aside draft holding the same ladder as the draft just autosaved adds nothing and is removed, as after **Open**. Discard, of a set-aside draft or a closed tab's, removes a draft only while its key still holds what was listed, so a tab left open cannot remove a draft that changed after it started; a closed tab's draft is also removed only while holding its lock, so neither Discard nor automatic removal touches a draft a tab has taken up since; when one has changed it and closed again, its row shows it as it is now, and the row stays, with an error, when the browser cannot remove it. Discarding the copy of an unreadable draft discards that draft as well while the browser still holds it, even after an edit that could not be autosaved, and autosave then tries again. When the browser has no room to set a draft aside, nothing is overwritten: the unreadable draft stays in place while autosave waits, with a notice, until the student discards it with **Discard it**. If its key holds a different draft by then, **Discard it** leaves that draft alone and autosave keeps waiting, with a message to reload.

Open refuses a file it does not fully understand, including unknown or repeated fields, element types, and versions. This prevents an older page from dropping part of a student's program.

Limits: 1 MiB per file, measured both as opened and as Save would write it, 256 rungs, 256 tags, 2,048 elements, 64 paths per branch, 16 levels of nested branches, and 2,048 bytes per comment. The compiled program has the [IR limits](ir-v2.md#limits-and-loader-checks) as well.

## Compiler rules

- Every rung needs a coil, and nothing can follow a coil. To drive several coils, put each on its own path of a branch; each path can have its own contacts before the coil.
- A tag has one ordinary coil, or any number of set and reset coils, but not both kinds. Coils cannot write inputs.
- An output or internal bit that a contact reads must have a coil of some kind.
- Bit coils need bits. Contacts need bits, or a timer or counter, whose done bit they read. Compares need an integer, timer, or counter tag; `move` and math coils an integer or counter tag; timer coils a timer; counter coils a counter; and `res` a timer or counter. A value that names a tag needs an integer, timer, or counter tag. The diagnostic names the tag and what it is. A motor's direction or stop-mode tag must be a bit.
- Each timer or counter that the ladder uses needs exactly one timer or counter coil to run it; `res` coils, and for counters `move` coils, may be added freely. A contact or compare may read a timer or counter above the rung that runs it, as ladder programs commonly do to stop what runs it, without a warning. It sees the value from the scan before, unless an earlier rung changed it in this scan with a `res` coil, or for a counter a `move` coil, as the IR describes.
- Any number of `move` and math coils may set an integer tag; the one that runs last in a scan wins. An integer tag that nothing moves into keeps its start value, so it works as a named constant. A compare above every `move` or math coil into its tag gets the same warning as a contact above every coil for its tag.
- An analog input's reading wavers, so a compare with `eq` or `ne` on it, as its tag or its value, is an error; `gt`, `ge`, `lt`, and `le` are allowed. A `move` or math coil cannot store into it. It can set a motor's speed, a target, or a servo position like any integer tag.
- Math coils work out their `value` and `value2` while the rung is on and store the result in their `tag` as `move` does: `{ "type": "add", "id": 7, "tag": "Sum", "value": "Parts", "value2": 1 }` adds 1 to `Parts` and stores it in `Sum`. `sub` takes `value2` from `value`, `mul` multiplies them, `div` divides `value` by `value2`, rounding toward zero, and `mod` keeps the remainder; `abs` has only a `value`, and stores it without its minus sign. Each value is a whole number or an integer, timer, or counter tag, as a `move` value is. The drawing shows the statement below the coil, as `Parts + 1`, `Parts ÷ 6`, `Parts mod 6`, or `|Speed|`, and screen readers hear it with its destination, as `Parts + 1 → Sum`. Results outside the integer range stop at the nearest limit, and a `div` or `mod` that divides by 0 while its rung is on stops the program, as the IR describes ([IR v2](ir-v2.md)). Editors from before 2026-12-19 refuse a project with a math coil.
- Set and reset coils act only while their rung is on, and the tag keeps its value otherwise. When both fire in one scan, the one on the later rung, or the lower path, wins.
- Edge contacts are on for one scan when their tag turns on (rising) or off (falling). Each edge contact remembers its own last value, and none fires on the first scan.
- A coil connected straight to the left rail is always on.
- An empty path beside contacts is an error, because it would bypass them.

## Share links

**Copy link** puts the project in the URL fragment, which browsers do not send to the server: `#p1=` followed by the saved project text (as **Save** writes it), compressed with gzip (`CompressionStream('gzip')`) and encoded as unpadded base64url. Gzip's CRC-32 is checked as the link unpacks, so a link changed in passing is refused as damaged rather than opening a different program. The `1` is the link encoding's version, separate from the project format's. Code: `web/src/project/share.ts`.

Opening the page with such a fragment, or changing to one, takes it off the address at once and then opens it as **Open** opens a file: it asks first about changes that are not in a file, and the text must pass the same checks. A link with another version number is refused as coming from a newer editor. Unpacking stops at the 1 MiB file limit, and a link that is not valid base64url, does not unpack, fails its checksum, or is not UTF-8 is refused as damaged. A name or description still being typed when a link arrives is applied first, so it counts as a change. Other fragments are left alone.

The examples make links of a few thousand characters at most. The editor notes when a link passes 8,000 characters, past which some chat and course tools cut it short.

## Storage in a Brain slot

The packaged binary holds the marker `VEXPLC_PAYLOAD_V2`, then three little-endian 32-bit sizes (capacity, program, project), then a 1 MiB data area with the program followed by the project. The two must fit in the area together. The Brain reads only the program. The editor's **Import VEX binary** reads the project back from a file saved with **Export VEX binary**. A slot or file with no project, such as the bare template, cannot be opened in the editor.
