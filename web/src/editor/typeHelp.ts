import { integerRange, isMathType, type LeafType } from '../project/types';

/** Each type as the Inspector lists it: its name, and its IEC name where that differs. */
export const typeNames: Record<LeafType, string> = {
  no: 'Normally open', nc: 'Normally closed', rising: 'Rising edge (P)', falling: 'Falling edge (N)',
  eq: 'Equal (=)', ne: 'Not equal (≠)', gt: 'Greater than (>)', ge: 'Greater or equal (≥)', lt: 'Less than (<)', le: 'Less or equal (≤)',
  inrange: 'In range (IN_RANGE)', outrange: 'Out of range (OUT_RANGE)',
  coil: 'Coil', set: 'Set (S)', reset: 'Reset (R)', move: 'Move',
  add: 'Add (ADD)', sub: 'Subtract (SUB)', mul: 'Multiply (MUL)', div: 'Divide (DIV)', mod: 'Modulo (MOD)', abs: 'Absolute value (ABS)',
  limit: 'Limit (LIMIT)', scale: 'Scale (SCALE)',
  ton: 'On-delay timer (TON)', tof: 'Off-delay timer (TOF)', tp: 'Pulse timer (TP)', ctu: 'Count up (CTU)', ctd: 'Count down (CTD)',
  res: 'Reset timer or counter (RES)',
};
/** What each type does. */
const typeHelp: Record<LeafType, string> = {
  no: 'On when the tag is on.', nc: 'On when the tag is off.',
  rising: 'On for one scan when the tag turns on.', falling: 'On for one scan when the tag turns off.',
  eq: 'On while the tag equals the value.', ne: 'On while the tag does not equal the value.',
  gt: 'On while the tag is greater than the value.', ge: 'On while the tag is greater than or equal to the value.',
  lt: 'On while the tag is less than the value.', le: 'On while the tag is less than or equal to the value.',
  inrange: 'On while the tag is from the low limit to the high limit, both included.',
  outrange: 'On while the tag is below the low limit or above the high limit.',
  coil: 'On while the rung is on.', set: 'Turns the tag on and leaves it on.', reset: 'Turns the tag off and leaves it off.',
  move: "Copies the value into an integer tag or a counter's count while the rung is on.",
  add: 'Stores a + b while the rung is on.', sub: 'Stores a − b while the rung is on.', mul: 'Stores a × b while the rung is on.',
  div: 'Stores a ÷ b, rounded toward zero, while the rung is on. Dividing by 0 stops the program.',
  mod: "Stores the remainder of a ÷ b, with a's sign, while the rung is on. Dividing by 0 stops the program.",
  abs: 'Stores a without its minus sign while the rung is on.',
  limit: 'Stores the value, kept from the low limit to the high limit, while the rung is on.',
  scale: 'Stores the value mapped from the input range onto the output range, rounded to the nearest whole number, while the rung is on. ' +
    'A value outside the input range goes past the output range; follow it with a Limit to stop there. ' +
    'An input range from tags with both ends equal stops the program, as dividing by 0 does.',
  ton: 'Done once the rung has been on for the preset.', tof: 'Done while the rung is on, and for the preset after it turns off.',
  tp: 'Turning the rung on starts a pulse, done for the preset. Turning it on again during a pulse does nothing.',
  ctu: 'Counts up each time the rung turns on. Done while the count is at or above the preset.',
  ctd: 'Counts down each time the rung turns on. Done while the count is at or below 0.',
  res: 'While the rung is on, resets a timer, sets an up counter to 0, or loads a down counter\'s preset.',
};
/** What a type does, as the Inspector's information button and the toolbar's lists show it. */
export function describeType(type: LeafType) {
  return typeHelp[type] + (isMathType(type) ?
    ` Results stop at the limits, ${integerRange.min.toLocaleString('en-US')} and ${integerRange.max.toLocaleString('en-US')}.` : '');
}
