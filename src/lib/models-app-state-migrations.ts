import type { EndpointContext } from './endpoint-context';

export type ContextDbMigrationsStrategy =
  | 'cli-localhost'
  | 'cli-cloudflare'
  | 'app-cloudflare'
  | 'app-taon-cloud';

export interface ContextDbMigrationsOptions {
  ctx?: EndpointContext;
  cwdWorker?: string;
  contextName?: string;
}

export interface ContextDbMigration {
  id: number;
  name: string;
  context: string;
  applied_at: string | null;
  status: MigrationStatus;
  up_sql?: string | null;
  down_sql?: string | null;
}

export interface ContextDbMigrationRevertOptions {
  timestamp?: number;
  all?: boolean;
}

export interface ContextDbMigrationProgress {
  total: number;
  completed: number;
  percentage: number;
  migrationName?: string;
  direction: 'up' | 'down';
}

export type ContextDbMigrationProgressCallback = (
  progress: ContextDbMigrationProgress,
) => void | Promise<void>;

export interface WranglerQueryResult<T> {
  results: T[];
  success: boolean;
  meta: Record<string, unknown>;
}

export interface MigrationToRevert {
  id: number;
  name: string;
  down_sql: string | null;
  applied_at: string;
}

export type TaonAppState =
  | 'running'
  | 'draining'
  | 'maintenance'
  | 'awaiting-deployment'
  | 'awaiting-migrations'
  | 'migration'
  | 'raw-migration'
  | 'migration-failed'
  | 'awaiting-rollback'
  | 'rollback'
  | 'rollback-failed';

export type TaonAppStateOperationType =
  | 'run-pending-migrations'
  | 'run-all-migrations'
  | 'run-single-migration'
  | 'revert-migrations'
  | 'raw-migration'
  | 'snapshot-create'
  | 'snapshot-restore'
  | 'deployment'
  | 'rollback';

export interface TaonAppStateOperationProgress {
  operationId: string;
  type: TaonAppStateOperationType;
  direction: MigrationCodeType | null;
  source: 'sudo' | 'cli' | 'deployment';
  title: string;
  message: string | null;
  currentStepName: string | null;
  completedSteps: number;
  totalSteps: number | null;
  startedAt: number;
  updatedAt: number;
  error: string | null;
}

export interface TaonAppStateOperationLogEntry {
  timestamp: number;
  step: string;
  message: string;
}

export type TaonAppStateCheckMode =
  | 'every-request'
  | 'interval'
  | 'request-count';

export type MigrationCodeType = 'up' | 'down';

export interface TaonAppStateCheckConfig {
  mode: TaonAppStateCheckMode;
  intervalMs: number;
  requestCount: number;
}

export interface TaonAppStateModel {
  id: number;
  state: TaonAppState;
  version: number;
  message: string | null;
  operationId: string | null;
  drainingUntil: number | null;
  plannedMaintenanceAt: number | null;
  estimatedResumeAt: number | null;
  updatedAt: number;
  checkMode: TaonAppStateCheckMode;
  checkIntervalMs: number;
  checkRequestCount: number;
  operationProgress: TaonAppStateOperationProgress | null;
  operationLog: TaonAppStateOperationLogEntry[];
}

export interface TaonAppStateSetOptions {
  message?: string | null;
  operationId?: string;
  expectedVersion?: number;
  drainDurationMs?: number;
  plannedMaintenanceAt?: number | null;
  estimatedResumeAt?: number | null;
}

export interface TaonPublicAppState {
  state: TaonAppState;
  available: boolean;
  message: string | null;
  progressPercentage: number | null;
  estimatedResumeAt: number | null;
  updatedAt: number;
  publicStepName: string | null;
}

export const TAON_APP_STATE_MAX_CACHE_MS = 5000;
export const TAON_APP_STATE_DEFAULT_DRAIN_MS = 10000;
export const TAON_APP_STATE_DEFAULT_CHECK_CONFIG: TaonAppStateCheckConfig = {
  mode: 'interval',
  intervalMs: 5000,
  requestCount: 100,
};

export interface RemoteMigration {
  id: number;
  name: string;
  context: string;
  applied_at: string | null;
  status: MigrationStatus;
  up_sql?: string | null;
  down_sql?: string | null;
}

export interface MigrationRegion {
  name: string;
  sql: string;
}

export interface MigrationPlan {
  sql: string;
  pending: string[];
  newMigrations: string[];
  skipped: string[];
}

export interface WranglerD1Result {
  success: boolean;
  results?: RemoteMigration[];
  error?: string;
}

export type MigrationStatus = 'completed' | 'pending';

export interface TaonMigrationSqlStatement {
  sql: string;
  parameters?: (string | number | null)[];
}

export interface TaonD1PreparedStatement {
  bind(...values: (string | number | null)[]): TaonD1PreparedStatement;
  all(): Promise<{ results?: unknown[] }>;
}

export interface TaonD1MigrationDatabase {
  prepare(sql: string): TaonD1PreparedStatement;
  batch(statements: TaonD1PreparedStatement[]): Promise<unknown>;
}

export interface MigrationTarget {
  name: string;
  type: 'localhost' | 'worker';
  cwdWorker?: string;
}

export interface MigrationTimestampOption {
  name: string;
  value: number;
}

export interface RemoteMigrationWithUpSql {
  id: number;
  name: string;
  context: string;
  up_sql: string | null;
}
