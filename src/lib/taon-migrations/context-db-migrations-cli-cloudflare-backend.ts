//#region imports
import {
  Helpers,
  UtilsCloudflare,
  UtilsMigrations,
  UtilsOs,
} from 'tnp-core/src';

import { Models } from '../models';
import {
  RemoteMigration,
  MigrationPlan,
  MigrationRegion,
} from '../models-app-state-migrations';

import { ContextDbMigrationsUtils } from './context-db-migrations.utils';
//#endregion

export class ContextDbMigrationsCliCloudflareBackend {
  //#region fields

  readonly strategy = 'cli-cloudflare' as const;

  //#endregion

  //#region constructor

  constructor(readonly cwdWorker: string) {
    if (!cwdWorker?.trim()) {
      throw new Error('Cloudflare worker directory is required');
    }
  }

  //#endregion

  //#region get migrations

  async getMigrations(contextName?: string): Promise<RemoteMigration[]> {
    //#region @backendFunc
    return ContextDbMigrationsUtils.getRemoteMigrations({
      cwdWorker: this.cwdWorker,
      contextName,
    });
    //#endregion
  }

  //#endregion

  //#region get pending migrations

  async getPendingMigrations(contextName?: string): Promise<RemoteMigration[]> {
    //#region @backendFunc
    return (await this.getMigrations(contextName)).filter(
      migration => migration.status === 'pending',
    );
    //#endregion
  }

  //#endregion

  //#region get completed migrations

  async getCompletedMigrations(
    contextName?: string,
  ): Promise<RemoteMigration[]> {
    //#region @backendFunc
    return (await this.getMigrations(contextName)).filter(
      migration => migration.status === 'completed',
    );
    //#endregion
  }

  //#endregion

  //#region get migration contexts

  async getContexts(): Promise<string[]> {
    //#region @backendFunc
    const migrations = await this.getMigrations();

    return [...new Set(migrations.map(migration => migration.context))].sort();
    //#endregion
  }

  //#endregion

  //#region is context db inited

  async isContextDbInited(
    requiredTableNames: readonly string[],
  ): Promise<boolean> {
    //#region @backendFunc
    return ContextDbMigrationsUtils.isContextDbInited(
      requiredTableNames,
      this.cwdWorker,
    );
    //#endregion
  }

  //#endregion

  //#region execute sql

  async executeSql(sql: string): Promise<void> {
    //#region @backendFunc
    if (!sql.trim()) {
      return;
    }

    await UtilsCloudflare.executeRemoteSql(sql, this.cwdWorker);
    //#endregion
  }

  //#endregion

  //#region get run sql

  async getRunSql(contextName: string): Promise<string> {
    //#region @backendFunc
    return ContextDbMigrationsUtils.getRemoteRunSQL(
      this.cwdWorker,
      contextName,
    );
    //#endregion
  }

  //#endregion

  //#region get revert sql

  async getRevertSql(contextName: string, timestamp: number): Promise<string> {
    //#region @backendFunc
    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      throw new Error(`Invalid migration timestamp: ${timestamp}`);
    }

    return ContextDbMigrationsUtils.getRevertSql(
      contextName,
      timestamp,
      this.cwdWorker,
    );
    //#endregion
  }

  //#endregion

  //#region run all not completed migrations

  async runAllNotCompletedMigrations(contextName?: string): Promise<void> {
    //#region @backendFunc
    const pendingMigrations = await this.getPendingMigrations(contextName);

    if (!pendingMigrations.length) {
      Helpers.info('No pending migrations detected');
      return;
    }

    const contexts = [
      ...new Set(pendingMigrations.map(migration => migration.context)),
    ];

    const scripts: {
      contextName: string;
      sql: string;
    }[] = [];

    for (const contextName of contexts) {
      const task = Helpers.actionStarted(
        `Preparing migrations for ${contextName}`,
      );

      const sql = await this.getRunSql(contextName);

      scripts.push({
        contextName,
        sql,
      });

      task.done();
    }

    for (const { contextName, sql } of scripts) {
      if (!sql.trim()) {
        continue;
      }

      const task = Helpers.actionStarted(
        `Running migrations for ${contextName}`,
      );

      await this.executeSql(sql);

      task.done();
    }

    Helpers.info('All pending migrations executed');
    //#endregion
  }

  //#endregion

  //#region revert migrations

  async revertMigrations(
    contextName: string,
    timestamp: number,
  ): Promise<void> {
    //#region @backendFunc
    const prepareTask = Helpers.actionStarted(
      `Preparing rollback for ${contextName}`,
    );

    const sql = await this.getRevertSql(contextName, timestamp);

    prepareTask.done();

    if (!sql.trim()) {
      Helpers.info(`No migrations to revert for ${contextName}`);
      return;
    }

    const task = Helpers.actionStarted(
      `Reverting ${contextName} to ` +
        UtilsMigrations.formatTimestamp(timestamp),
    );

    await this.executeSql(sql);

    task.done();

    Helpers.info(`Migrations reverted for ${contextName}`);
    //#endregion
  }

  //#endregion

  //#region prepare deployment sql

  async prepareDeploymentSql(options: {
    mode: Models.DBRecreateMode;
    sql: string;
    contextName: string;
  }): Promise<MigrationPlan> {
    //#region @backendFunc
    return ContextDbMigrationsUtils.prepareRemoteDeploymentSql({
      ...options,
      cwdWorker: this.cwdWorker,
    });
    //#endregion
  }

  //#endregion

  //#region update migration sql

  async updateMigrationSql(
    contextName: string,
    upCode: MigrationRegion[],
    downCode: MigrationRegion[],
  ): Promise<void> {
    //#region @backendFunc
    const sql = ContextDbMigrationsUtils.getUpDownUpdateSQL(
      contextName,
      upCode,
      downCode,
    );

    if (!sql.trim()) {
      return;
    }

    const task = Helpers.actionStarted(
      `Updating stored migration SQL for ${contextName}`,
    );

    await this.executeSql(sql);

    task.done();
    //#endregion
  }

  //#endregion

  //#region mark deployment as ready

  async markDeploymentAsReady(deploymentId: string): Promise<void> {
    //#region @backendFunc
    await ContextDbMigrationsUtils.markDeploymentAsReady(
      deploymentId,
      this.cwdWorker,
    );
    //#endregion
  }

  //#endregion
}
