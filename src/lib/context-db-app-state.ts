//#region imports
//#region @backend
//#region @esmRemove
import { UtilsCloudflare } from 'tnp-core/src';
//#endregion
//#endregion
import { Table } from 'taon-typeorm/src';

import { TAON_APP_STATE_META_TABLE_NAME } from './constants';
import type { EndpointContext } from './endpoint-context';
import { TaonHelpers } from './helpers/taon-helpers';
import {
  TaonAppState,
  TaonAppStateModel,
  TaonAppStateSetOptions,
  TaonAppStateCheckConfig,
  TaonPublicAppState,
  TAON_APP_STATE_MAX_CACHE_MS,
  TAON_APP_STATE_DEFAULT_DRAIN_MS,
  TaonAppStateCheckMode,
  TaonAppStateOperationProgress,
  type WranglerQueryResult,
  TaonAppStateOperationLogEntry,
} from './models-app-state-migrations';
//#endregion

const ENABLED_STATE_OWNER = false;

export class ContextAppStateBackend {
  //#region fields / table schema
  public static table = new Table({
    name: TAON_APP_STATE_META_TABLE_NAME,
    columns: [
      { name: 'id', type: 'integer', isPrimary: true },
      { name: 'state', type: 'varchar', default: "'running'" },
      { name: 'version', type: 'integer', default: 0 },
      { name: 'message', type: 'text', isNullable: true },
      { name: 'operationId', type: 'varchar', isNullable: true },
      { name: 'drainingUntil', type: 'bigint', isNullable: true },
      { name: 'plannedMaintenanceAt', type: 'bigint', isNullable: true },
      { name: 'estimatedResumeAt', type: 'bigint', isNullable: true },
      { name: 'updatedAt', type: 'bigint', default: 0 },
      {
        name: 'checkMode',
        type: 'varchar',
        default: "'interval'" as TaonAppStateCheckMode,
      },
      { name: 'checkIntervalMs', type: 'integer', default: 5000 },
      { name: 'checkRequestCount', type: 'integer', default: 100 },
      { name: 'operationProgress', type: 'text', isNullable: true },
      { name: 'operationLog', type: 'text', isNullable: true },
    ],
  });

  get table() {
    return ContextAppStateBackend.table;
  }

  private cachedState?: TaonAppStateModel;

  private lastStateCheck = 0;

  private requestsSinceLastCheck = 0;

  private cacheGeneration = 0;
  //#endregion

  constructor(private ctx: EndpointContext) {}

  //#region API

  //#region API / taon app state meta create query
  public static get TAON_APP_STATE_META__CREATE_QUERY(): string {
    //#region @websqlFunc
    return TaonHelpers.createSqliteTableSql(this.table);
    //#endregion
  }

  get TAON_APP_STATE_META__CREATE_QUERY() {
    return ContextAppStateBackend.TAON_APP_STATE_META__CREATE_QUERY;
  }
  //#endregion

  //#region API / ensure app state table exists
  public static async ensureAppStateTableExists(
    cwdWorker: string,
  ): Promise<void> {
    //#region @backendFunc
    //#region @esmRemove
    if (!cwdWorker?.trim()) {
      throw new Error('Worker directory is required');
    }

    await UtilsCloudflare.executeRemoteSql(
      this.TAON_APP_STATE_META__CREATE_QUERY,
      cwdWorker,
    );
    await UtilsCloudflare.executeRemoteSql(
      this.initialStateInsertSql(),
      cwdWorker,
    );
    return;
    //#endregion
    throw new Error(
      'Remote application state initialization requires the Node.js CLI',
    );
    //#endregion
  }

  public async ensureAppStateTableExists(): Promise<void> {
    //#region @websqlFunc
    const connection = this.ctx.connection;
    if (this.ctx.isRemoteHost || !connection) {
      return;
    }

    await connection.query(this.TAON_APP_STATE_META__CREATE_QUERY);
    await connection.query(ContextAppStateBackend.initialStateInsertSql());
    //#endregion
  }

  private static initialStateInsertSql(): string {
    //#region @websqlFunc
    return `INSERT INTO "${this.table.name}" (id, state, updatedAt)
      VALUES (1, 'running', ${Date.now()})
      ON CONFLICT(id) DO NOTHING`;
    //#endregion
  }
  //#endregion

  //#region API / invlidate cace
  public invalidateCache(): void {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    this.cacheGeneration++;
    this.cachedState = undefined;
    this.requestsSinceLastCheck = 0;
    this.lastStateCheck = 0;
    //#endregion
  }

  //#region private methods / should refresh state
  private shouldRefreshState(): boolean {
    //#region @websqlFunc
    const state = this.cachedState;
    if (!state) return true;
    const ttl = Math.min(state.checkIntervalMs, TAON_APP_STATE_MAX_CACHE_MS);
    if (!Number.isFinite(ttl) || Date.now() - this.lastStateCheck >= ttl)
      return true;
    switch (state.checkMode) {
      case 'every-request':
        return true;
      case 'interval':
        return false;
      case 'request-count':
        return this.requestsSinceLastCheck >= state.checkRequestCount;
      default:
        return true;
    }
    //#endregion
  }
  //#endregion

  //#region methods / get state
  async getState(forceRefresh = false): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    this.requestsSinceLastCheck++;
    if (!forceRefresh && !this.shouldRefreshState())
      return { ...this.cachedState! };
    const startedAt = Date.now();
    const generation = this.cacheGeneration;
    const state = await this.readStateFromDatabase();
    if (
      generation === this.cacheGeneration &&
      startedAt >= this.lastStateCheck
    ) {
      this.cachedState = { ...state };
      this.lastStateCheck = startedAt;
      this.requestsSinceLastCheck = 0;
    }
    return state;
    //#endregion
  }
  //#endregion

  //#region methods / get check config
  async getCheckConfig(): Promise<TaonAppStateCheckConfig> {
    //#region @websqlFunc
    const state = await this.getState(true);
    return {
      mode: state.checkMode,
      intervalMs: state.checkIntervalMs,
      requestCount: state.checkRequestCount,
    };
    //#endregion
  }
  //#endregion

  //#region methods / set check config
  async setCheckConfig(config: TaonAppStateCheckConfig): Promise<void> {
    //#region @websqlFunc
    if (
      !['every-request', 'interval', 'request-count'].includes(config.mode) ||
      !Number.isSafeInteger(config.intervalMs) ||
      config.intervalMs < 1 ||
      config.intervalMs > TAON_APP_STATE_MAX_CACHE_MS ||
      !Number.isSafeInteger(config.requestCount) ||
      config.requestCount < 1
    ) {
      throw new Error('Invalid application state check configuration');
    }
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId)
      throw new Error('Cannot change configuration during an owned operation');
    await this.updateVersioned(
      current,
      'checkMode = $1, checkIntervalMs = $2, checkRequestCount = $3',
      [config.mode, config.intervalMs, config.requestCount],
    );
    //#endregion
  }
  //#endregion
  //#endregion

  //#region API / set state
  public static async setState(
    cwdWorker: string,
    state: TaonAppState,
    options: TaonAppStateSetOptions = {},
  ): Promise<TaonAppStateModel> {
    //#region @backendFunc
    //#region @esmRemove
    if (!cwdWorker?.trim()) {
      throw new Error('Worker directory is required');
    }

    const execute = async (sql: string) => {
      const results = await UtilsCloudflare.executeWranglerQuery<
        WranglerQueryResult<Record<string, unknown>>[]
      >(sql, cwdWorker);

      if (
        !Array.isArray(results) ||
        !results.length ||
        results.some(result => result.success !== true)
      ) {
        throw new Error('Failed to query application state in remote D1');
      }
      return results;
    };

    const tableName = this.table.name;
    const [currentResult] = await execute(
      `SELECT * FROM "${tableName}" WHERE id = 1`,
    );
    const current = this.decodeStateRow(currentResult.results?.[0]);

    return this.applyStateTransition(
      current,
      state,
      options,
      async (assignments, values) => {
        const parameters = [...values, Date.now(), current.version];
        const sql = this.versionedUpdateSql(assignments, values.length).replace(
          /\$(\d+)/g,
          (_, index: string) => {
            const value = parameters[Number(index) - 1];
            if (value === null) return 'NULL';
            if (typeof value === 'string') {
              return `CAST(X'${Buffer.from(value, 'utf8').toString('hex')}' AS TEXT)`;
            }
            if (typeof value === 'number' && Number.isSafeInteger(value)) {
              return String(value);
            }
            throw new Error('Invalid application state SQL parameter');
          },
        );

        const [result] = await execute(sql);
        if (result.results?.length !== 1) {
          throw new Error(
            'Application state changed concurrently or no updated row was returned',
          );
        }
        return this.decodeStateRow(result.results[0]);
      },
    );
    //#endregion
    throw new Error('Remote application state updates require the Node.js CLI');
    //#endregion
  }

  public async setState(
    state: TaonAppState,
    options: TaonAppStateSetOptions = {},
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const current = await this.getState(true);
    return ContextAppStateBackend.applyStateTransition(
      current,
      state,
      options,
      (assignments, values) =>
        this.updateVersioned(current, assignments, values),
    );
    //#endregion
  }

  private static async applyStateTransition(
    current: TaonAppStateModel,
    state: TaonAppState,
    options: TaonAppStateSetOptions,
    update: (
      assignments: string,
      values: unknown[],
    ) => Promise<TaonAppStateModel>,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const transitions: Record<TaonAppState, TaonAppState[]> = {
      running: ['running', 'draining', 'maintenance', 'migration', 'migration'],
      draining: [
        'maintenance',
        'awaiting-deployment',
        'awaiting-migrations',
        'migration',
        'raw-migration',
        'rollback',
        'migration-failed',
        'running',
      ],
      maintenance: ['maintenance', 'draining', 'running'],
      'awaiting-deployment': ['running', 'awaiting-migrations', 'draining'],
      'awaiting-migrations': ['migration', 'awaiting-rollback', 'running'],
      migration: [
        'migration',
        'running',
        'migration-failed',
        'awaiting-migrations',
      ],
      'raw-migration': ['maintenance', 'running', 'migration-failed'],
      'migration-failed': ['migration', 'awaiting-rollback', 'maintenance'],
      'awaiting-rollback': ['rollback'],
      rollback: ['running', 'maintenance', 'rollback-failed'],
      'rollback-failed': ['rollback', 'maintenance'],
    };
    if (!transitions[current.state]?.includes(state))
      throw new Error(`Invalid state transition: ${current.state} -> ${state}`);
    if (
      options.expectedVersion !== undefined &&
      options.expectedVersion !== current.version
    )
      throw new Error('Application state version conflict');
    if (
      ENABLED_STATE_OWNER &&
      current.operationId &&
      current.operationId !== options.operationId
    )
      throw new Error('Application state is owned by another operation');
    if (ENABLED_STATE_OWNER && state === 'draining' && !options.operationId)
      throw new Error('Draining requires an operation ID');
    if (
      [
        'awaiting-deployment',
        'awaiting-migrations',
        'migration',
        'raw-migration',
        'rollback',
        'maintenance',
      ].includes(state) &&
      current.state === 'draining' &&
      Date.now() < (current.drainingUntil ?? Infinity)
    )
      throw new Error('Draining period has not finished');
    if (
      state === 'running' &&
      ['migration-failed', 'rollback-failed'].includes(current.state)
    )
      throw new Error('Cannot resume after a failed operation');
    if (
      ENABLED_STATE_OWNER &&
      state === 'running' &&
      current.operationId &&
      (!options.operationId || options.operationId !== current.operationId)
    )
      throw new Error('Cannot resume while an operation owns the application');
    const duration = options.drainDurationMs ?? TAON_APP_STATE_DEFAULT_DRAIN_MS;
    if (
      !Number.isSafeInteger(duration) ||
      duration < TAON_APP_STATE_MAX_CACHE_MS
    )
      throw new Error('Invalid drain duration');
    const owned = [
      'draining',
      'awaiting-deployment',
      'awaiting-migrations',
      'migration',
      'raw-migration',
      'migration-failed',
      'awaiting-rollback',
      'rollback',
      'rollback-failed',
    ].includes(state);
    return update(
      'state = $1, message = $2, operationId = $3, drainingUntil = $4, plannedMaintenanceAt = $5, estimatedResumeAt = $6',
      [
        state,
        options.message ?? null,
        ENABLED_STATE_OWNER && owned
          ? (options.operationId ?? current.operationId)
          : null,
        state === 'draining' ? Date.now() + duration : null,
        options.plannedMaintenanceAt === undefined
          ? current.plannedMaintenanceAt
          : options.plannedMaintenanceAt,
        options.estimatedResumeAt ?? null,
      ],
    );
    //#endregion
  }
  //#endregion

  //#region API / is allowed to run not sudo commands
  public async isAllowedToRunNotSudoCommands(): Promise<boolean> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    try {
      return this.isAvailable(await this.getState());
    } catch {
      return false;
    }
    //#endregion
  }
  //#endregion

  //#region API / get public state
  public async getPublicState(): Promise<TaonPublicAppState> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const state = await this.getState(true);
    const progress = state.operationProgress;
    const progressPercentage =
      progress?.totalSteps == null
        ? null
        : progress.totalSteps === 0
          ? 100
          : Math.min(
              100,
              Math.max(
                0,
                Math.round(
                  (progress.completedSteps / progress.totalSteps) * 100,
                ),
              ),
            );
    return {
      state: state.state,
      available: this.isAvailable(state),
      message: state.message,
      progressPercentage,
      estimatedResumeAt: state.estimatedResumeAt,
      updatedAt: state.updatedAt,
      publicStepName:
        progress?.currentStepName && progress.source === 'sudo'
          ? 'Application operation in progress'
          : null,
    };
    //#endregion
  }
  //#endregion

  //#region API / wait for draining
  public async waitForDraining(operationId: string): Promise<void> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const state = await this.getState(true);
    if (
      state.state !== 'draining' ||
      (ENABLED_STATE_OWNER && state.operationId !== operationId) ||
      state.drainingUntil === null
    )
      throw new Error(
        'Application is not draining or the operation owner does not match',
      );
    await new Promise<void>(resolve =>
      setTimeout(resolve, Math.max(0, state.drainingUntil! - Date.now())),
    );
    //#endregion
  }
  //#endregion

  //#region API / operation coordinator
  public async prepareOperation(
    progress: Omit<
      TaonAppStateOperationProgress,
      'startedAt' | 'updatedAt' | 'completedSteps' | 'error'
    > &
      Partial<
        Pick<
          TaonAppStateOperationProgress,
          'startedAt' | 'updatedAt' | 'completedSteps' | 'error'
        >
      >,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const current = await this.getState(true);
    if (
      ENABLED_STATE_OWNER &&
      current.operationId &&
      current.operationId !== progress.operationId
    )
      throw new Error('Another application operation owns the application');
    const now = Date.now();
    const operationProgress: TaonAppStateOperationProgress = {
      ...progress,
      completedSteps: progress.completedSteps ?? 0,
      startedAt: progress.startedAt ?? now,
      updatedAt: progress.updatedAt ?? now,
      error: progress.error ?? null,
    };
    return this.updateVersioned(
      current,
      'operationProgress = $1, operationId = $2',
      [
        JSON.stringify(operationProgress),
        ENABLED_STATE_OWNER ? progress.operationId : null,
      ],
    );
    //#endregion
  }

  public async acquireOperationLock(
    operationId: string,
    drainDurationMs = TAON_APP_STATE_DEFAULT_DRAIN_MS,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    if (ENABLED_STATE_OWNER && !operationId)
      throw new Error('Operation ID is required');
    const current = await this.getState(true);
    if (
      ENABLED_STATE_OWNER &&
      current.operationId &&
      current.operationId !== operationId
    )
      throw new Error('Another application operation owns the application');
    return this.setState('draining', {
      operationId,
      drainDurationMs,
      expectedVersion: current.version,
    });
    //#endregion
  }

  public async updateOperationProgress(
    operationId: string,
    changes: Partial<TaonAppStateOperationProgress>,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId !== operationId)
      throw new Error('Application operation ownership conflict');
    if (!current.operationProgress)
      throw new Error('Missing application operation progress');
    if (changes.completedSteps != null) {
      const total = changes.totalSteps ?? current.operationProgress.totalSteps;
      if (
        !Number.isSafeInteger(changes.completedSteps) ||
        changes.completedSteps < 0 ||
        (total != null && changes.completedSteps > total)
      )
        throw new Error('Invalid operation progress');
    }
    const operationProgress: TaonAppStateOperationProgress = {
      ...current.operationProgress,
      ...changes,
      operationId,
      updatedAt: Date.now(),
    };
    return this.updateVersioned(current, 'operationProgress = $1', [
      JSON.stringify(operationProgress),
    ]);
    //#endregion
  }

  public async appendOperationLog(
    operationId: string,
    step: string,
    message: string,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId !== operationId)
      throw new Error('Application operation ownership conflict');
    const entries: TaonAppStateOperationLogEntry[] = [
      ...current.operationLog,
      { timestamp: Date.now(), step, message },
    ].slice(-100);
    return this.updateVersioned(current, 'operationLog = $1', [
      JSON.stringify(entries),
    ]);
    //#endregion
  }

  public async failOperation(
    operationId: string,
    error: string,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId !== operationId)
      throw new Error('Application operation ownership conflict');
    const progress = current.operationProgress
      ? { ...current.operationProgress, error, updatedAt: Date.now() }
      : null;
    const nextState: TaonAppState =
      current.state === 'rollback' ? 'rollback-failed' : 'migration-failed';
    return this.setState(nextState, {
      operationId,
      expectedVersion: current.version,
      message: error,
    }).then(async state => {
      if (progress) {
        await this.updateOperationProgress(operationId, progress);
      }
      return state;
    });
    //#endregion
  }

  public async retryOperation(operationId: string): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId !== operationId)
      throw new Error('Application operation ownership conflict');
    const nextState: TaonAppState =
      current.state === 'rollback-failed' ? 'rollback' : 'migration';
    return this.setState(nextState, {
      operationId,
      expectedVersion: current.version,
      message: null,
    });
    //#endregion
  }

  public async completeOperation(
    operationId: string,
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const current = await this.getState(true);
    if (ENABLED_STATE_OWNER && current.operationId !== operationId)
      throw new Error('Application operation ownership conflict');
    if (
      ['migration-failed', 'rollback-failed', 'maintenance'].includes(
        current.state,
      )
    )
      throw new Error(
        'Cannot complete a failed or manual-maintenance operation',
      );
    return this.setState('running', {
      operationId,
      expectedVersion: current.version,
      message: null,
      estimatedResumeAt: null,
    });
    //#endregion
  }
  //#endregion

  //#endregion

  //#region private methods

  //#region private methods / query database
  private async query(sql: string, parameters: unknown[] = []): Promise<any> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const runner = this.ctx.connection.createQueryRunner();
    try {
      await runner.connect();
      return await runner.query(sql, parameters);
    } finally {
      await runner.release();
    }
    //#endregion
  }
  //#endregion

  //#region private methods / read state from database
  private async readStateFromDatabase(): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const rows = await this.query(
      `SELECT * FROM ${this.table.name} WHERE id = 1`,
    );
    return ContextAppStateBackend.decodeStateRow(rows?.[0]);
    //#endregion
  }

  private static decodeStateRow(
    raw: Record<string, unknown> | undefined,
  ): TaonAppStateModel {
    //#region @websqlFunc
    if (!raw) throw new Error('Missing application state row');
    const row: Record<string, unknown> = { ...raw };
    for (const key of [
      'id',
      'version',
      'updatedAt',
      'checkIntervalMs',
      'checkRequestCount',
      'drainingUntil',
      'plannedMaintenanceAt',
      'estimatedResumeAt',
    ]) {
      if (row[key] != null) row[key] = Number(row[key]);
    }
    for (const key of ['operationProgress', 'operationLog']) {
      if (typeof row[key] === 'string') {
        try {
          row[key] = JSON.parse(row[key]);
        } catch {
          row[key] = key === 'operationLog' ? [] : null;
        }
      }
    }
    if (!Array.isArray(row.operationLog)) row.operationLog = [];
    if (row.operationProgress == null) row.operationProgress = null;
    return row as unknown as TaonAppStateModel;
    //#endregion
  }
  //#endregion

  //#region private methods / update versioned
  private async updateVersioned(
    current: TaonAppStateModel,
    assignments: string,
    values: unknown[],
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    const rows = await this.query(
      ContextAppStateBackend.versionedUpdateSql(assignments, values.length),
      [...values, Date.now(), current.version],
    );
    this.invalidateCache();
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new Error(
        'Application state changed concurrently or driver did not return updated row',
      );
    }
    return this.readStateFromDatabase();
    //#endregion
  }
  //#endregion

  private static versionedUpdateSql(
    assignments: string,
    valueCount: number,
  ): string {
    //#region @websqlFunc
    return `UPDATE "${this.table.name}" SET ${assignments}, version = version + 1,
       updatedAt = $${valueCount + 1}
       WHERE id = 1 AND version = $${valueCount + 2} RETURNING *`;
    //#endregion
  }

  //#region private methods / is available
  private isAvailable(state: TaonAppStateModel): boolean {
    //#region @websqlFunc
    return (
      state.state === 'running' &&
      (state.plannedMaintenanceAt === null ||
        Date.now() < state.plannedMaintenanceAt)
    );
    //#endregion
  }
  //#endregion

  //#endregion
}
