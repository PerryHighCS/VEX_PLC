# Intermediate representation (IR) v2

Status: emitted by the TypeScript ladder compiler (`web/src/compiler/ladder.ts`) and run by the portable C++ loader and interpreter. The [ladder editor](project-format.md) produces it. Ordered scans have not been accepted on a physical Brain.

The ladder editor uses v2. MakersDeck programs stay on [v1](ir-v1.md), with unchanged behavior. One Brain application runs both. Everything in the v1 document applies to v2 except the differences below.

## Differences from v1

| | v1 | v2 |
| --- | --- | --- |
| `version` | `1` | `2` |
| Order | Networks read the previous scan; order has no effect | Networks run in file order |
| Reads | Snapshot from the start of the scan | Current value, including writes made earlier in the same scan |
| Writes | One `write` field per network | `WRITE` instructions; a network has no `write` field |
| End of network | One value left on the stack | Empty stack, after at least one `WRITE` |

## Added instructions

| Instruction | Stack effect | Meaning |
| --- | --- | --- |
| `["DUP"]` | Push one | Copy the top value |
| `["WRITE", tag]` | Pop one | Store the value in `tag`; later reads in this scan see it |

Each output or internal tag has exactly one `WRITE` in the whole program. Input tags cannot be written. Both instructions are errors in a v1 program.

`DUP` lets a rung evaluate its condition once and then drive several coils. Without it, a rung such as `[/M0]` driving both `(M0)` and `(Q0)` would read the changed `M0` for its second coil.

```json
{
  "sourceNodeId": 1,
  "evaluate": [["READ", "M0"], ["NOT"], ["DUP"], ["WRITE", "M0"], ["WRITE", "Q0"]],
  "instructionSourceNodeIds": [2, 2, 1, 3, 4]
}
```

## Scan

1. Copy the physical inputs. They stay fixed for the whole scan.
2. Run each network in order. Outputs and internal bits start at their values from the previous scan.
3. Commit every value together after the last network. The controller then updates the physical outputs.

A failed scan commits nothing, clears all values, and stays stopped until reset or reload, as in v1. Physical outputs never show a value from the middle of a scan.

## What the ladder compiler emits

- One network per rung, in drawing order. `sourceNodeId` is the rung ID. Instruction sources are contact or coil IDs; instructions that belong to no single element use the rung ID.
- Contacts in series combine with `AND`, and parallel paths with `OR`.
- Coils end their path. Parallel coil paths run top to bottom, so a contact on a lower path sees coils written on the paths above it.
- Only tags used on a rung are declared. Unused tags stay in the project file and need no port.

See the [project format](project-format.md) for what students save and for the diagnostics.
