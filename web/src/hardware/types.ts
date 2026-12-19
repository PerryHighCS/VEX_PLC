export type ThreeWirePort = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Binding =
  | { device: 'digitalInput'; port: ThreeWirePort }
  | { device: 'digitalOutput'; port: ThreeWirePort }
  | { device: 'led'; port: ThreeWirePort }
  | { device: AnalogSensor; port: ThreeWirePort }
  | { device: MotorReading; port: number }
  | { device: 'motorZero'; port: number }
  | { device: 'threeWireMotor'; port: ThreeWirePort; velocityPct: NumberSetting; direction: DirectionSetting }
  | { device: 'servo'; port: ThreeWirePort; onPositionPct: NumberSetting; offPositionPct: NumberSetting }
  | { device: 'motor'; port: number; velocityPct: NumberSetting } & (
      { mode: 'run'; direction: DirectionSetting; stopMode: StopSetting } | { mode: 'position'; targetPositionDeg: NumberSetting; stopMode: StopMode }
    );

/**
 * A fixed number, or an integer tag the Brain reads each scan. From a tag, a speed is clamped to -100...100 (negative
 * runs the other way), a servo position to 0-100, and a target is in degrees, unclamped.
 */
export type NumberSetting = number | { tag: string };

/** Three-wire sensors that give an analog input a reading of 0–100%. */
export type AnalogSensor = 'potentiometer' | 'lightSensor' | 'lineTracker';
export const analogSensors: readonly AnalogSensor[] = ['potentiometer', 'lightSensor', 'lineTracker'];
export const isAnalogSensor = (device: string): device is AnalogSensor => (analogSensors as readonly string[]).includes(device);
/** A Smart Motor's position in degrees or speed in rpm, read on its Smart Port whether or not the program drives it. */
export type MotorReading = 'motorPosition' | 'motorSpeed';
export const motorReadings: readonly MotorReading[] = ['motorPosition', 'motorSpeed'];
export const isMotorReading = (device: string): device is MotorReading => (motorReadings as readonly string[]).includes(device);
/** A device that names a Smart Motor tag or a Smart Port, alongside whatever else uses that port: a reading, or a zero. */
export const isMotorLink = (device: string): device is MotorReading | 'motorZero' => isMotorReading(device) || device === 'motorZero';

export type Direction = 'forward' | 'reverse';
/** A fixed direction, or a tag: reverse while it is ON, forward while it is OFF. */
export type DirectionSetting = Direction | { tag: string };
export type StopMode = 'coast' | 'brake' | 'hold';
/** A fixed stop mode, or a tag: brake while it is ON, coast while it is OFF. Smart Motors in run mode only. */
export type StopSetting = StopMode | { tag: string };

export interface HardwareTag {
  name: string;
  role: 'input' | 'output';
  /** An analog input: an integer input read from an analog sensor or a Smart Motor. */
  analog?: boolean;
  label?: string;
}

// Keep text drafts so blank/invalid values remain editable without coercion.
export interface AssignmentDraft {
  device: '' | 'digitalInput' | 'digitalOutput' | 'led' | 'motor' | 'threeWireMotor' | 'servo' | AnalogSensor | MotorReading | 'motorZero';
  /** A Smart Port, for a motor reading or zero that names no motor tag. */
  port: string;
  /** For a motor reading or zero: the Smart Motor output tag whose port it names, or '' to use `port`. */
  motorTag: string;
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
  /** 'tag' takes the setting from the matching tag field, an integer tag. See numberSettings. */
  velocitySource: NumberSource;
  velocityTag: string;
  targetSource: NumberSource;
  targetTag: string;
  onPositionSource: NumberSource;
  onPositionTag: string;
  offPositionSource: NumberSource;
  offPositionTag: string;
}
export type NumberSource = 'number' | 'tag';
export type Assignments = Record<string, AssignmentDraft>;
