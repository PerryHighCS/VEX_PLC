export type ThreeWirePort = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Binding =
  | { device: 'digitalInput'; port: ThreeWirePort }
  | { device: 'digitalOutput'; port: ThreeWirePort }
  | { device: 'led'; port: ThreeWirePort }
  | { device: 'threeWireMotor'; port: ThreeWirePort; velocityPct: number; direction: DirectionSetting }
  | { device: 'servo'; port: ThreeWirePort; onPositionPct: number; offPositionPct: number }
  | { device: 'motor'; port: number; velocityPct: number; stopMode: StopMode } & (
      { mode: 'run'; direction: DirectionSetting } | { mode: 'position'; targetPositionDeg: number }
    );

export type Direction = 'forward' | 'reverse';
/** A fixed direction, or a tag: reverse while it is ON, forward while it is OFF. */
export type DirectionSetting = Direction | { tag: string };
export type StopMode = 'coast' | 'brake' | 'hold';

export interface HardwareTag {
  name: string;
  role: 'input' | 'output';
  label?: string;
}

// Keep text drafts so blank/invalid values remain editable without coercion.
export interface AssignmentDraft {
  device: '' | 'digitalInput' | 'digitalOutput' | 'led' | 'motor' | 'threeWireMotor' | 'servo';
  port: string;
  velocityPct: string;
  mode: 'run' | 'position';
  /** 'tag' takes the direction from directionTag. */
  direction: Direction | 'tag';
  directionTag: string;
  stopMode: StopMode;
  targetPositionDeg: string;
  onPositionPct: string;
  offPositionPct: string;
}
export type Assignments = Record<string, AssignmentDraft>;
