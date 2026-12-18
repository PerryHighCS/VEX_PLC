export type ThreeWirePort = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Binding =
  | { device: 'digitalInput'; port: ThreeWirePort }
  | { device: 'digitalOutput'; port: ThreeWirePort }
  | { device: 'led'; port: ThreeWirePort }
  | { device: 'threeWireMotor'; port: ThreeWirePort; velocityPct: number; direction: DirectionSetting }
  | { device: 'servo'; port: ThreeWirePort; onPositionPct: number; offPositionPct: number }
  | { device: 'motor'; port: number; velocityPct: number } & (
      { mode: 'run'; direction: DirectionSetting; stopMode: StopSetting } | { mode: 'position'; targetPositionDeg: number; stopMode: StopMode }
    );

export type Direction = 'forward' | 'reverse';
/** A fixed direction, or a tag: reverse while it is ON, forward while it is OFF. */
export type DirectionSetting = Direction | { tag: string };
export type StopMode = 'coast' | 'brake' | 'hold';
/** A fixed stop mode, or a tag: brake while it is ON, coast while it is OFF. Smart Motors in run mode only. */
export type StopSetting = StopMode | { tag: string };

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
  /** 'tag' takes the stop mode from stopTag. */
  stopMode: StopMode | 'tag';
  stopTag: string;
  targetPositionDeg: string;
  onPositionPct: string;
  offPositionPct: string;
}
export type Assignments = Record<string, AssignmentDraft>;
