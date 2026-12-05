//#region imports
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
} from './models';
//#endregion

export class ContextAppStateBackend {
  //#region fields / table schema
  readonly table = new Table({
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
    ],
  });

  private cachedState?: TaonAppStateModel;

  private lastStateCheck = 0;

  private requestsSinceLastCheck = 0;

  private cacheGeneration = 0;
  //#endregion

  constructor(private ctx: EndpointContext) {}

  //#region API

  //#region API / taon app state meta create query
  public get TAON_APP_STATE_META__CREATE_QUERY(): string {
    //#region @websqlFunc
    return TaonHelpers.createSqliteTableSql(this.table);
    //#endregion
  }
  //#endregion

  //#region API / ensure app state table exists
  public async ensureAppStateTableExists(): Promise<void> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const runner = this.ctx.connection.createQueryRunner();
    try {
      await runner.connect();
      await runner.createTable(this.table, true);
      const existing = await runner.getTable(this.table.name);
      if (
        !existing ||
        this.table.columns.some(c => !existing.findColumnByName(c.name))
      ) {
        throw new Error(
          'Application state system table requires a schema upgrade',
        );
      }
      await runner.query(
        `INSERT INTO ${this.table.name} (id, state, updatedAt)
         VALUES (1, 'running', $1) ON CONFLICT(id) DO NOTHING`,
        [Date.now()],
      );
    } finally {
      await runner.release();
    }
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
    if (current.operationId)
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
  public async setState(
    state: TaonAppState,
    options: TaonAppStateSetOptions = {},
  ): Promise<TaonAppStateModel> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const current = await this.getState(true);
    const transitions: Record<TaonAppState, TaonAppState[]> = {
      running: ['running', 'draining'],
      draining: [
        'maintenance',
        'awaiting-migrations',
        'migration',
        'raw-migration',
        'migration-failed',
        'running',
      ],
      maintenance: ['maintenance', 'draining', 'running'],
      'awaiting-migrations': ['migration', 'awaiting-rollback'],
      migration: ['maintenance', 'running', 'migration-failed'],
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
    if (current.operationId && current.operationId !== options.operationId)
      throw new Error('Application state is owned by another operation');
    if (state === 'draining' && !options.operationId)
      throw new Error('Draining requires an operation ID');
    if (
      ['migration', 'raw-migration', 'maintenance'].includes(state) &&
      current.state === 'draining' &&
      Date.now() < (current.drainingUntil ?? Infinity)
    )
      throw new Error('Draining period has not finished');
    const duration = options.drainDurationMs ?? TAON_APP_STATE_DEFAULT_DRAIN_MS;
    if (
      !Number.isSafeInteger(duration) ||
      duration < TAON_APP_STATE_MAX_CACHE_MS
    )
      throw new Error('Invalid drain duration');
    const owned = [
      'draining',
      'migration',
      'raw-migration',
      'migration-failed',
    ].includes(state);
    return this.updateVersioned(
      current,
      'state = $1, message = $2, operationId = $3, drainingUntil = $4, plannedMaintenanceAt = $5, estimatedResumeAt = $6',
      [
        state,
        options.message ?? null,
        owned ? (options.operationId ?? current.operationId) : null,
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
    const state = await this.getState();
    return {
      state: state.state,
      available: this.isAvailable(state),
      message: state.message,
      estimatedResumeAt: state.estimatedResumeAt,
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
      state.operationId !== operationId ||
      state.drainingUntil === null
    )
      throw new Error('Draining operation is not owned');
    await new Promise<void>(resolve =>
      setTimeout(resolve, Math.max(0, state.drainingUntil! - Date.now())),
    );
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
    if (!rows[0]) throw new Error('Missing application state row');
    const row = rows[0];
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
    return row;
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
      `UPDATE ${this.table.name} SET ${assignments}, version = version + 1,
       updatedAt = $${values.length + 1}
       WHERE id = 1 AND version = $${values.length + 2} RETURNING *`,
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
