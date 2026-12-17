export type ThreeWirePort = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Binding =
  | { device: 'digitalInput'; port: ThreeWirePort }
  | { device: 'digitalOutput'; port: ThreeWirePort }
  | { device: 'led'; port: ThreeWirePort }
  | { device: 'threeWireMotor'; port: ThreeWirePort; velocityPct: number; direction: Direction }
  | { device: 'servo'; port: ThreeWirePort; onPositionPct: number; offPositionPct: number }
  | { device: 'motor'; port: number; velocityPct: number; stopMode: StopMode } & (
      { mode: 'run'; direction: Direction } | { mode: 'position'; targetPositionDeg: number }
    );

export type Direction = 'forward' | 'reverse';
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
  direction: Direction;
  stopMode: StopMode;
  targetPositionDeg: string;
  onPositionPct: string;
  offPositionPct: string;
}
export type Assignments = Record<string, AssignmentDraft>;
