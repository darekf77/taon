//#region imports
import { QueryRunner, Table, TableColumn, TableIndex } from 'taon-typeorm/src';
import { UtilsMigrations, UtilsOs } from 'tnp-core/src';

import { TAON_MIGRATION_META_TABLE_NAME } from '../constants';
import type { EndpointContext } from '../endpoint-context';
import { TaonHelpers } from '../helpers/taon-helpers';
import {
  MigrationStatus,
  TaonMigrationSqlStatement,
  ContextDbMigration,
  ContextDbMigrationRevertOptions,
  ContextDbMigrationProgressCallback,
  ContextDbMigrationsOptions,
  ContextDbMigrationsStrategy,
} from '../models-app-state-migrations';
//#endregion

export abstract class ContextDbMigrationsAbstractBackend {
  //#region fields

  abstract readonly strategy: ContextDbMigrationsStrategy;

  get MIGRATION_STATUS_COMPLETED() {
    return ContextDbMigrationsAbstractBackend.MIGRATION_STATUS_COMPLETED;
  }

  public static MIGRATION_STATUS_COMPLETED: MigrationStatus = 'completed';

  get MIGRATION_STATUS_PENDING() {
    return ContextDbMigrationsAbstractBackend.MIGRATION_STATUS_PENDING;
  }

  public static MIGRATION_STATUS_PENDING: MigrationStatus = 'pending';

  protected readonly ctx?: EndpointContext;

  protected readonly cwdWorker?: string;

  protected readonly options: ContextDbMigrationsOptions;

  get table() {
    return ContextDbMigrationsAbstractBackend.table;
  }

  public static readonly table = new Table({
    name: TAON_MIGRATION_META_TABLE_NAME,
    columns: [
      {
        name: 'id',
        type: 'integer',
        isPrimary: true,
        isGenerated: true,
        generationStrategy: 'increment',
      },
      {
        name: 'name',
        type: 'varchar',
        length: '255',
        isUnique: true,
        isNullable: false,
      },
      {
        name: 'context',
        type: 'varchar',
        length: '255',
        isNullable: false,
      },
      {
        name: 'applied_at',
        type: 'timestamp',
        default: 'CURRENT_TIMESTAMP',
        isNullable: true,
      },
      {
        name: 'status',
        type: 'varchar',
        length: '50',
        default: `'${this.MIGRATION_STATUS_COMPLETED}'`,
        isNullable: false,
      },
      {
        name: 'up_sql',
        type: 'text',
        isNullable: true,
      },
      {
        name: 'down_sql',
        type: 'text',
        isNullable: true,
      },
    ],
  });

  //#endregion

  //#region constructor

  constructor(options: ContextDbMigrationsOptions = {}) {
    this.options = options;
    this.ctx = options.ctx;
    this.cwdWorker = options.cwdWorker;
  }

  //#endregion

  //#region getters

  get contextName(): string {
    const name = this.options.contextName ?? this.ctx?.contextName;

    if (!name) {
      throw new Error('Migration context name is required');
    }

    return name;
  }

  protected get requiredCtx(): EndpointContext {
    if (!this.ctx) {
      throw new Error(`EndpointContext is required for ${this.strategy}`);
    }

    return this.ctx;
  }

  protected get requiredCwdWorker(): string {
    if (!this.cwdWorker) {
      throw new Error(`cwdWorker is required for ${this.strategy}`);
    }

    return this.cwdWorker;
  }

  protected get hasLocalConnection(): boolean {
    return !!this.ctx && !this.ctx.isRemoteHost && !!this.ctx.connection;
  }

  public static get TAON_MIGRATION_META__CREATE_QUERY() {
    return TaonHelpers.createSqliteTableSql(this.table);
  }

  get TAON_MIGRATION_META__CREATE_QUERY(): string {
    return ContextDbMigrationsAbstractBackend.TAON_MIGRATION_META__CREATE_QUERY;
  }

  //#endregion

  //#region abstract methods

  abstract getMigrations(): Promise<ContextDbMigration[]>;

  abstract markAllMigrationsAsApplied(): Promise<void>;

  protected abstract executeMigrationUp(
    migration: ContextDbMigration,
  ): Promise<void>;

  protected abstract executeMigrationDown(
    migration: ContextDbMigration,
  ): Promise<void>;

  //#endregion

  //#region ensure migration table exists

  async ensureMigrationTableExists(): Promise<void> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return;
    }
    await this.ctx?.connection.query(this.TAON_MIGRATION_META__CREATE_QUERY);
    //#endregion
  }
  //#endregion

  //#region clear migration table

  async clearMigrationTable(): Promise<void> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return;
    }

    await this.withQueryRunner(async queryRunner => {
      await queryRunner.query(
        `DELETE FROM ${TAON_MIGRATION_META_TABLE_NAME}
         WHERE context = $1`,
        [this.contextName],
      );
    });
    //#endregion
  }

  //#endregion

  //#region run all not completed migrations

  async runAllNotCompletedMigrations(
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<string[]> {
    //#region @websqlFunc
    const allMigraions = await this.getMigrations();

    const migrations = this.sortMigrations(
      allMigraions.filter(
        migration => migration.status === this.MIGRATION_STATUS_PENDING,
      ),
      'up',
    );

    return await this.executeMigrations(migrations, 'up', onProgress);
    //#endregion
  }

  //#endregion

  //#region revert migrations

  async revertMigrations(
    options: ContextDbMigrationRevertOptions,
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<string[]> {
    //#region @websqlFunc
    options = options ?? {};

    this.validateRevertOptions(options);

    const migrations = this.sortMigrations(
      (await this.getMigrations()).filter(
        migration =>
          migration.status === this.MIGRATION_STATUS_COMPLETED &&
          (options.all ||
            this.getMigrationTimestamp(migration.name) > options.timestamp!),
      ),
      'down',
    );

    return await this.executeMigrations(migrations, 'down', onProgress);
    //#endregion
  }

  //#endregion

  //#region run all migrations

  async runAllMigrations(
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<string[]> {
    //#region @websqlFunc
    await this.revertMigrations({ all: true }, onProgress);

    return this.runAllNotCompletedMigrations(onProgress);
    //#endregion
  }

  //#endregion

  //#region run single migration

  async runSingleMigration(
    name: string,
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<void> {
    //#region @websqlFunc
    const migrations = this.sortMigrations(await this.getMigrations());

    const index = migrations.findIndex(migration => migration.name === name);

    if (index === -1) {
      throw new Error(`Migration "${name}" was not found`);
    }

    const migration = migrations[index];

    if (migration.status !== this.MIGRATION_STATUS_PENDING) {
      throw new Error(
        `Migration "${name}" cannot be applied with status "${migration.status}"`,
      );
    }

    const missingPrerequisite = migrations
      .slice(0, index)
      .find(migration => migration.status !== this.MIGRATION_STATUS_COMPLETED);

    if (missingPrerequisite) {
      throw new Error(
        `Migration "${name}" cannot run before ` +
          `"${missingPrerequisite.name}"`,
      );
    }

    await this.executeMigrations([migration], 'up', onProgress);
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
    const executed: string[] = [];
    const total = migrations.length;

    for (const migration of migrations) {
      await onProgress?.({
        total,
        completed: executed.length,
        percentage: Math.round((executed.length / total) * 100),
        migrationName: migration.name,
        direction,
      });

      this.ctx?.logMigrations &&
        console.log(`[${this.strategy}] ${direction}: ${migration.name}`);

      if (direction === 'up') {
        await this.executeMigrationUp(migration);
      } else {
        await this.executeMigrationDown(migration);
      }

      executed.push(migration.name);
    }

    await onProgress?.({
      total,
      completed: executed.length,
      percentage: 100,
      direction,
    });

    return executed;
    //#endregion
  }

  //#endregion

  //#region query runner

  protected async withQueryRunner<T>(
    callback: (queryRunner: QueryRunner) => Promise<T>,
    transaction = true,
  ): Promise<T> {
    //#region @websqlFunc
    const connection = this.requiredCtx.connection;

    if (!connection) {
      throw new Error(`Database connection is required for ${this.strategy}`);
    }

    const queryRunner = connection.createQueryRunner();

    try {
      await queryRunner.connect();

      if (transaction) {
        await queryRunner.startTransaction();
      }

      const result = await callback(queryRunner);

      if (transaction) {
        await queryRunner.commitTransaction();
      }

      return result;
    } catch (error) {
      if (transaction && queryRunner.isTransactionActive) {
        try {
          await queryRunner.rollbackTransaction();
        } catch (rollbackError) {
          console.error(
            'Migration transaction rollback failed:',
            rollbackError,
          );
        }
      }

      this.ctx?.logMigrations &&
        console.error(`[${this.strategy}] Migration operation failed:`, error);

      throw error;
    } finally {
      if (!queryRunner.isReleased) {
        await queryRunner.release();
      }
    }
    //#endregion
  }

  //#endregion

  //#region validate revert options

  protected validateRevertOptions(
    options: ContextDbMigrationRevertOptions,
  ): void {
    if (
      !options.all &&
      (options.timestamp === undefined ||
        !UtilsMigrations.isValidTimestamp(options.timestamp))
    ) {
      throw new Error(
        `Invalid migration revert timestamp: ${options.timestamp}`,
      );
    }
  }

  //#endregion

  //#region timestamp

  protected getMigrationTimestamp(name: string): number {
    const timestamp = Number(UtilsMigrations.getTimestampFromClassName(name));

    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      throw new Error(`Invalid migration name: ${name}`);
    }

    return timestamp;
  }

  //#endregion

  //#region sort migrations

  protected sortMigrations(
    migrations: ContextDbMigration[],
    direction: 'up' | 'down' = 'up',
  ): ContextDbMigration[] {
    const multiplier = direction === 'up' ? 1 : -1;

    return [...migrations].sort((a, b) => {
      const timestampDifference =
        this.getMigrationTimestamp(a.name) - this.getMigrationTimestamp(b.name);

      return multiplier * (timestampDifference || a.name.localeCompare(b.name));
    });
  }

  //#endregion

  //#region parse migration sql

  protected parseMigrationSql(
    value?: string | null,
  ): TaonMigrationSqlStatement[] {
    if (value === null || value === undefined) {
      throw new Error('Missing migration SQL');
    }

    let statements: unknown;

    try {
      statements = JSON.parse(value);
    } catch {
      throw new Error('Migration SQL is not valid JSON');
    }

    if (
      !Array.isArray(statements) ||
      !statements.every(
        statement =>
          statement &&
          typeof statement.sql === 'string' &&
          statement.sql.trim() &&
          (statement.parameters === undefined ||
            (Array.isArray(statement.parameters) &&
              statement.parameters.every(
                parameter =>
                  parameter === null ||
                  typeof parameter === 'string' ||
                  (typeof parameter === 'number' && Number.isFinite(parameter)),
              ))),
      )
    ) {
      throw new Error('Invalid migration SQL format');
    }

    return statements as TaonMigrationSqlStatement[];
  }

  //#endregion

  //#region log select all

  protected async logSelectALl(
    migrationName: string,
    queryRunner: QueryRunner,
  ) {
    //#region @websqlFunc
    console.log(
      migrationName,
      (
        await queryRunner.query(
          `SELECT name
           FROM ${TAON_MIGRATION_META_TABLE_NAME}
           WHERE context = $1`,
          [this.contextName],
        )
      ).map(migration => migration.name),
    );
    //#endregion
  }

  //#endregion
}
