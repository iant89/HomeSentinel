import { z } from 'zod';

// ============================================================================
// Roles & Permissions (Section 52, 53)
// ============================================================================

export const RoleSchema = z.enum(['PARENT', 'ADMIN']);
export type Role = z.infer<typeof RoleSchema>;

export const PermissionSchema = z.enum([
  'DEVICE_VIEW',
  'DEVICE_MANAGE',
  'DEVICE_ENROLL',
  'DEVICE_REVOKE',
  'LOCK_CREATE',
  'LOCK_CANCEL',
  'DEVICE_UNLOCK',
  'SCREEN_VIEW',
  'SCREEN_START',
  'SCREEN_STOP',
  'POLICY_MANAGE',
  'SCHEDULE_MANAGE',
  'AUDIT_VIEW',
  'SYSTEM_MANAGE',
]);
export type Permission = z.infer<typeof PermissionSchema>;

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  ADMIN: [
    'DEVICE_VIEW',
    'DEVICE_MANAGE',
    'DEVICE_ENROLL',
    'DEVICE_REVOKE',
    'LOCK_CREATE',
    'LOCK_CANCEL',
    'DEVICE_UNLOCK',
    'SCREEN_VIEW',
    'SCREEN_START',
    'SCREEN_STOP',
    'POLICY_MANAGE',
    'SCHEDULE_MANAGE',
    'AUDIT_VIEW',
    'SYSTEM_MANAGE',
  ],
  PARENT: [
    'DEVICE_VIEW',
    'DEVICE_MANAGE',
    'DEVICE_ENROLL',
    'LOCK_CREATE',
    'LOCK_CANCEL',
    'DEVICE_UNLOCK',
    'SCREEN_VIEW',
    'SCREEN_START',
    'SCREEN_STOP',
    'POLICY_MANAGE',
    'SCHEDULE_MANAGE',
    'AUDIT_VIEW',
  ],
};

// ============================================================================
// Device & Display Models (Section 9, 25, 70)
// ============================================================================

export const DeviceStateSchema = z.enum([
  'UNKNOWN',
  'ENROLLING',
  'ONLINE',
  'OFFLINE',
  'LOCKED',
  'ERROR',
  'RECOVERY',
]);
export type DeviceState = z.infer<typeof DeviceStateSchema>;

export const DisplayInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  refreshRate: z.number().positive().default(60),
  primary: z.boolean().default(false),
  position: z.object({ x: z.number().int(), y: z.number().int() }).default({ x: 0, y: 0 }),
  scaling: z.number().positive().default(1),
});
export type DisplayInfo = z.infer<typeof DisplayInfoSchema>;

export const DeviceCapabilitiesSchema = z.object({
  screenCapture: z.boolean().default(true),
  webRTC: z.boolean().default(true),
  shutdown: z.boolean().default(true),
  restart: z.boolean().default(true),
  multiMonitor: z.boolean().default(false),
  hardwareEncoding: z.boolean().default(false),
});
export type DeviceCapabilities = z.infer<typeof DeviceCapabilitiesSchema>;

export const DeviceTelemetrySchema = z.object({
  cpuUsage: z.number().min(0).max(100).optional(),
  memoryUsage: z.number().min(0).max(100).optional(),
  uptimeSeconds: z.number().nonnegative().optional(),
  networkState: z.string().optional(),
});
export type DeviceTelemetry = z.infer<typeof DeviceTelemetrySchema>;

// ============================================================================
// Lock & Policy Models (Section 16, 17, 19, 86)
// ============================================================================

export const LockTypeSchema = z.enum(['TIMED', 'UNTIL_UNLOCKED', 'SCHEDULED', 'EMERGENCY']);
export type LockType = z.infer<typeof LockTypeSchema>;

export const LockPriority: Record<LockType, number> = {
  EMERGENCY: 400,
  UNTIL_UNLOCKED: 300,
  TIMED: 200,
  SCHEDULED: 100,
};

export const LockPolicySchema = z.object({
  lockState: z.enum(['LOCKED', 'UNLOCKED']),
  lockType: LockTypeSchema.nullable().default(null),
  expiresAt: z.string().datetime().nullable().default(null),
  message: z.string().default('Your computer is currently locked.'),
  reason: z.string().nullable().default(null),
  policyVersion: z.number().int().nonnegative().default(1),
});
export type LockPolicy = z.infer<typeof LockPolicySchema>;

export const LockScreenConfigSchema = z.object({
  backgroundColor: z.string().default('#0f1115'),
  accentColor: z.string().default('#3b82f6'),
  textColor: z.string().default('#f3f4f6'),
  logoUrl: z.string().nullable().default(null),
  title: z.string().default('Device Locked'),
  message: z.string().default('Your computer is currently locked by a parent.'),
  showCountdown: z.boolean().default(true),
  showDeviceInfo: z.boolean().default(true),
  showChildInfo: z.boolean().default(true),
  showLockReason: z.boolean().default(true),
  alignment: z.enum(['left', 'center', 'right']).default('center'),
  fontFamily: z.string().default('Inter, system-ui, sans-serif'),
});
export type LockScreenConfig = z.infer<typeof LockScreenConfigSchema>;

// ============================================================================
// Command & Action Models (Section 14, 15)
// ============================================================================

export const ActionTypeSchema = z.enum([
  'LOCK',
  'UNLOCK',
  'SHUTDOWN',
  'RESTART',
  'SLEEP',
  'GET_STATUS',
  'GET_DISPLAYS',
  'UPDATE_POLICY',
  'UPDATE_LOCK_SCREEN',
  'START_SCREEN_SESSION',
  'STOP_SCREEN_SESSION',
  'UPDATE_AGENT',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const CommandStateSchema = z.enum([
  'CREATED',
  'QUEUED',
  'DISPATCHED',
  'ACKNOWLEDGED',
  'EXECUTING',
  'COMPLETED',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
]);
export type CommandState = z.infer<typeof CommandStateSchema>;

// ============================================================================
// Screen Session Models (Section 26, 27)
// ============================================================================

export const ScreenQualitySchema = z.enum(['LOW', 'BALANCED', 'HIGH']);
export type ScreenQuality = z.infer<typeof ScreenQualitySchema>;

export const ScreenSessionStatusSchema = z.enum([
  'CREATED',
  'AUTHORIZING',
  'CONNECTING',
  'STREAMING',
  'STOPPING',
  'COMPLETED',
  'FAILED',
  'EXPIRED',
  'DENIED',
]);
export type ScreenSessionStatus = z.infer<typeof ScreenSessionStatusSchema>;

// ============================================================================
// Audit Event Models (Section 22, 77)
// ============================================================================

export const AuditActionSchema = z.enum([
  'DEVICE_ENROLLED',
  'DEVICE_REVOKED',
  'DEVICE_CONNECTED',
  'DEVICE_DISCONNECTED',
  'LOCK_CREATED',
  'LOCK_STARTED',
  'LOCK_EXPIRED',
  'LOCK_CANCELLED',
  'DEVICE_UNLOCKED',
  'UNLOCK_CODE_CREATED',
  'UNLOCK_CODE_USED',
  'UNLOCK_CODE_REJECTED',
  'KILL_FILE_CREATED',
  'COMMAND_CREATED',
  'COMMAND_COMPLETED',
  'COMMAND_FAILED',
  'SCREEN_SESSION_STARTED',
  'SCREEN_SESSION_STOPPED',
  'SCREEN_SESSION_DENIED',
  'POLICY_UPDATED',
  'AGENT_STARTED',
  'AGENT_STOPPED',
  'AGENT_RECOVERED',
  'TAMPER_EVENT',
  'INVALID_ENROLLMENT',
  'INVALID_CREDENTIAL',
  'UNAUTHORIZED_COMMAND',
  'RATE_LIMIT_TRIGGERED',
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;
