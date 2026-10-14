export type ThreeWirePort = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Binding =
  | { device: 'digitalInput'; port: ThreeWirePort }
  | { device: 'motor'; port: number; velocityPct: number };

// Validation and physical device availability checks are implementation milestones.
