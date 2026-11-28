import { z } from 'zod';
import {
  ActionTypeSchema,
  CommandStateSchema,
  DeviceCapabilitiesSchema,
  DeviceStateSchema,
  DeviceTelemetrySchema,
  DisplayInfoSchema,
  LockPolicySchema,
  LockScreenConfigSchema,
  ScreenQualitySchema,
} from './models.js';

export const PROTOCOL_VERSION = 1;

// ============================================================================
// Agent -> Server Messages
// ============================================================================

export const AgentHelloSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('AGENT_HELLO'),
  deviceId: z.string(),
  credential: z.string(),
  agentVersion: z.string(),
  hostname: z.string(),
  operatingSystem: z.string(),
  operatingSystemVersion: z.string(),
  currentUser: z.string().nullable().optional(),
  displays: z.array(DisplayInfoSchema).default([]),
  capabilities: DeviceCapabilitiesSchema.default({}),
  policyVersion: z.number().int().nonnegative().default(0),
  lockState: z.enum(['LOCKED', 'UNLOCKED']).default('UNLOCKED'),
});

export const HeartbeatSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('HEARTBEAT'),
  timestamp: z.string().datetime(),
  currentUser: z.string().nullable().optional(),
  state: DeviceStateSchema.optional(),
  telemetry: DeviceTelemetrySchema.optional(),
});

export const CommandAckSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('COMMAND_ACK'),
  commandId: z.string(),
  state: CommandStateSchema,
});

export const CommandResultSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('COMMAND_RESULT'),
  commandId: z.string(),
  state: z.enum(['COMPLETED', 'FAILED', 'EXPIRED']),
  result: z.record(z.unknown()).optional(),
  error: z.string().optional(),
});

export const DeviceStatusMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('DEVICE_STATUS'),
  state: DeviceStateSchema,
  currentUser: z.string().nullable().optional(),
  displays: z.array(DisplayInfoSchema).optional(),
  telemetry: DeviceTelemetrySchema.optional(),
});

export const PolicyStateMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('POLICY_STATE'),
  policy: LockPolicySchema,
});

export const TamperEventMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('TAMPER_EVENT'),
  event: z.enum([
    'LOCK_SCREEN_TERMINATED',
    'SESSION_HELPER_TERMINATED',
    'SCREEN_PROCESS_TERMINATED',
    'AGENT_CRASH',
    'SERVICE_RECOVERY',
  ]),
  details: z.string().optional(),
  timestamp: z.string().datetime(),
});

export const ScreenSignalMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('SCREEN_SIGNAL'),
  sessionId: z.string(),
  signalType: z.enum(['OFFER', 'ANSWER', 'ICE_CANDIDATE', 'SESSION_STATE', 'ERROR']),
  payload: z.record(z.unknown()),
});

export const AgentMessageSchema = z.discriminatedUnion('type', [
  AgentHelloSchema,
  HeartbeatSchema,
  CommandAckSchema,
  CommandResultSchema,
  DeviceStatusMsgSchema,
  PolicyStateMsgSchema,
  TamperEventMsgSchema,
  ScreenSignalMsgSchema,
]);

export type AgentMessage = z.infer<typeof AgentMessageSchema>;

// ============================================================================
// Server -> Agent Messages
// ============================================================================

export const ServerCommandMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('COMMAND'),
  id: z.string(),
  action: ActionTypeSchema,
  payload: z.record(z.unknown()).default({}),
  expiresAt: z.string().datetime(),
  correlationId: z.string(),
});

export const ServerPolicyUpdateMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('POLICY_UPDATE'),
  policy: LockPolicySchema,
});

export const ServerConfigUpdateMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('CONFIG_UPDATE'),
  lockScreenConfig: LockScreenConfigSchema.optional(),
});

export const ServerScreenSignalMsgSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  type: z.literal('SCREEN_SIGNAL'),
  sessionId: z.string(),
  signalType: z.enum(['START', 'STOP', 'OFFER', 'ANSWER', 'ICE_CANDIDATE', 'QUALITY_CHANGE']),
  displayId: z.string().optional(),
  quality: ScreenQualitySchema.optional(),
  payload: z.record(z.unknown()).default({}),
});

export const ServerMessageSchema = z.discriminatedUnion('type', [
  ServerCommandMsgSchema,
  ServerPolicyUpdateMsgSchema,
  ServerConfigUpdateMsgSchema,
  ServerScreenSignalMsgSchema,
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;
