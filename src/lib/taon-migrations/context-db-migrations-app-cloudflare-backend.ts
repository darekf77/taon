//#region imports
import { TAON_MIGRATION_META_TABLE_NAME } from '../constants';
import {
  ContextDbMigration,
  ContextDbMigrationProgressCallback,
} from '../models-app-state-migrations';

import { ContextDbMigrationsAbstractBackend } from './context-db-migrations-abstract-backend';
//#endregion

export class ContextDbMigrationsAppCloudflareBackend extends ContextDbMigrationsAbstractBackend {
  readonly strategy = 'app-cloudflare' as const;

  //#region getters

  private get D1() {
    const ctx = this.requiredCtx;

    if (!ctx.isProductionCloudflare) {
      throw new Error('Stored SQL migrations require production Cloudflare');
    }

    if (!ctx.D1) {
      throw new Error('Cloudflare D1 is not configured');
    }

    return ctx.D1;
  }

  //#endregion

  //#region ensure migration table exists

  async ensureMigrationTableExists(): Promise<void> {
    //#region @websqlFunc
    await this.D1.prepare(
      this.TAON_MIGRATION_META__CREATE_QUERY.replace(
        /^CREATE TABLE\s+/i,
        'CREATE TABLE IF NOT EXISTS ',
      ),
    ).run();

    const result = await this.D1.prepare(
      `PRAGMA table_info("${TAON_MIGRATION_META_TABLE_NAME}")`,
    ).all<{ name: string }>();

    const existingColumns = new Set(
      (result.results ?? []).map(column => column.name),
    );

    for (const name of ['up_sql', 'down_sql']) {
      if (!existingColumns.has(name)) {
        await this.D1.prepare(
          `ALTER TABLE "${TAON_MIGRATION_META_TABLE_NAME}"
           ADD COLUMN "${name}" TEXT`,
        ).run();

        this.ctx.logMigrations &&
          console.log(`Added migration column: ${name}`);
      }
    }

    await this.D1.prepare(
      `CREATE INDEX IF NOT EXISTS "IDX_NAME"
       ON "${TAON_MIGRATION_META_TABLE_NAME}" ("name")`,
    ).run();
    //#endregion
  }

  //#endregion

  //#region get migrations

  async getMigrations(): Promise<ContextDbMigration[]> {
    //#region @websqlFunc
    const result = await this.D1.prepare(
      `SELECT *
       FROM "${TAON_MIGRATION_META_TABLE_NAME}"
       WHERE context = ?`,
    )
      .bind(this.contextName)
      .all<ContextDbMigration>();

    return this.sortMigrations(result.results ?? []);
    //#endregion
  }

  //#endregion

  //#region clear migration table

  async clearMigrationTable(): Promise<void> {
    //#region @websqlFunc
    await this.D1.prepare(
      `DELETE FROM "${TAON_MIGRATION_META_TABLE_NAME}"
       WHERE context = ?`,
    )
      .bind(this.contextName)
      .run();
    //#endregion
  }

  //#endregion

  //#region mark all migrations as applied

  async markAllMigrationsAsApplied(): Promise<void> {
    //#region @websqlFunc
    await this.D1.prepare(
      `UPDATE "${TAON_MIGRATION_META_TABLE_NAME}"
       SET status = ?, applied_at = CURRENT_TIMESTAMP
       WHERE context = ? AND status = ?`,
    )
      .bind(
        this.MIGRATION_STATUS_COMPLETED,
        this.contextName,
        this.MIGRATION_STATUS_PENDING,
      )
      .run();

    this.ctx.logMigrations &&
      console.log(
        `All registered migrations marked as applied for ${this.contextName}`,
      );
    //#endregion
  }

  //#endregion

  //#region execute migrations

  protected async executeMigrations(
    migrations: ContextDbMigration[],
    direction: 'up' | 'down',
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<string[]> {
    //#region @websqlFunc
    for (const migration of migrations) {
      this.getMigrationStatements(migration, direction);
    }

    return await super.executeMigrations(migrations, direction, onProgress);
    //#endregion
  }

  //#endregion

  //#region get migration statements

  private getMigrationStatements(
    migration: ContextDbMigration,
    direction: 'up' | 'down',
  ) {
    const value = direction === 'up' ? migration.up_sql : migration.down_sql;

    try {
      return this.parseMigrationSql(value);
    } catch (error) {
      throw new Error(
        `Invalid ${direction} SQL for migration "${migration.name}"`,
        { cause: error },
      );
    }
  }

  //#endregion

  //#region execute migration up

  protected async executeMigrationUp(
    migration: ContextDbMigration,
  ): Promise<void> {
    //#region @websqlFunc
    await this.executeStoredMigration(migration, 'up');
    //#endregion
  }

  //#endregion

  //#region execute migration down

  protected async executeMigrationDown(
    migration: ContextDbMigration,
  ): Promise<void> {
    //#region @websqlFunc
    await this.executeStoredMigration(migration, 'down');
    //#endregion
  }

  //#endregion

  //#region execute stored migration

  private async executeStoredMigration(
    migration: ContextDbMigration,
    direction: 'up' | 'down',
  ): Promise<void> {
    //#region @websqlFunc
    if (migration.context !== this.contextName) {
      throw new Error(
        `Migration "${migration.name}" belongs to another context`,
      );
    }

    const statements = this.getMigrationStatements(migration, direction);

    const status =
      direction === 'up'
        ? this.MIGRATION_STATUS_COMPLETED
        : this.MIGRATION_STATUS_PENDING;

    const appliedAt = direction === 'up' ? 'CURRENT_TIMESTAMP' : 'NULL';

    const preparedStatements = statements.map(statement => {
      const prepared = this.D1.prepare(statement.sql);

      return statement.parameters?.length
        ? prepared.bind(...statement.parameters)
        : prepared;
    });

    const updateMetadata = this.D1.prepare(
      `UPDATE "${TAON_MIGRATION_META_TABLE_NAME}"
       SET status = ?, applied_at = ${appliedAt}
       WHERE id = ? AND context = ?`,
    ).bind(status, migration.id, this.contextName);

    await this.D1.batch([...preparedStatements, updateMetadata]);
    //#endregion
  }

  //#endregion
}
