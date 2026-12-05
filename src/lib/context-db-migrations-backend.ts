//#region imports
import {
  Column,
  DataSource,
  Entity,
  EntitySchema,
  Index,
  PrimaryGeneratedColumn,
  QueryRunner,
  Table,
  TableColumn,
  TableIndex,
} from 'taon-typeorm/src';
import { CoreModels, Helpers, UtilsMigrations, UtilsOs, _ } from 'tnp-core/src';

import { TaonBaseMigration } from './base-classes/base-migration';
import { TAON_MIGRATION_META_TABLE_NAME } from './constants';
import type { EndpointContext } from './endpoint-context';
import { ClassHelpers } from './helpers/class-helpers';
import { MigrationStatus, Models, TaonMigrationSqlStatement } from './models';
import { TaonHelpers } from './helpers/taon-helpers';
//#endregion

export class ContextDbMigrationsBackend {
  //#region fields

  //#region fields / migration statuses
  readonly MIGRATION_STATUS_COMPLETED: MigrationStatus = 'completed';

  readonly MIGRATION_STATUS_PENDING: MigrationStatus = 'pending';
  //#endregion

  //#region fields / migration table schema
  readonly table = new Table({
    name: TAON_MIGRATION_META_TABLE_NAME,
    columns: [
      {
        name: 'id',
        type: 'integer',
        isPrimary: true, // Mark it as the primary key
        isGenerated: true, // Enable auto-generation
        generationStrategy: 'increment', // Use auto-increment strategy
      },
      {
        name: 'name',
        type: 'varchar',
        length: '255',
        isUnique: true, // Ensure the name is unique
        isNullable: false, // Ensure this field is required
      },
      {
        // context is a part of name
        name: 'context',
        type: 'varchar',
        length: '255',
        isNullable: false, // Optional context for migrations (e.g., tenant or module name)
      },
      {
        name: 'applied_at',
        type: 'timestamp',
        default: 'CURRENT_TIMESTAMP', // Automatically set the timestamp
        isNullable: true,
      },
      {
        name: 'status',
        type: 'varchar',
        length: '50',
        default: `'${this.MIGRATION_STATUS_COMPLETED}'`,
        isNullable: false,
      },
      { name: 'up_sql', type: 'text', isNullable: true },
      { name: 'down_sql', type: 'text', isNullable: true },
      // { // TODO not needed for now
      //   name: 'checksum',
      //   type: 'varchar',
      //   length: '64',
      //   isNullable: true, // Optional field to store a hash/checksum of migration file
      // },
    ],
  });

  //#endregion

  public get TAON_MIGRATION_META__CREATE_QUERY(): string {
    return TaonHelpers.createSqliteTableSql(this.table);
  }

  //#endregion

  //#region constructor

  constructor(private ctx: EndpointContext) {}
  //#endregion

  //#region methods & getters / make sure migration table exists
  async ensureMigrationTableExists(): Promise<void> {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const queryRunner = this.ctx.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    // Check if the table already exists
    const hasTable = await queryRunner.hasTable(TAON_MIGRATION_META_TABLE_NAME);
    if (hasTable) {
      if (UtilsOs.isRunningInCloudflareWorker()) {
        for (const name of ['up_sql', 'down_sql']) {
          if (
            !(await queryRunner.hasColumn(TAON_MIGRATION_META_TABLE_NAME, name))
          ) {
            await queryRunner.addColumn(
              TAON_MIGRATION_META_TABLE_NAME,
              new TableColumn({ name, type: 'text', isNullable: true }),
            );
          }
        }
      }
      this.ctx.logMigrations &&
        console.log(`Table ${TAON_MIGRATION_META_TABLE_NAME} already exists.`);
      await queryRunner.commitTransaction();
      await queryRunner.release();
      return; // Exit early if the table exists
    }

    try {
      await queryRunner.createTable(this.table);
      await queryRunner.createIndex(
        TAON_MIGRATION_META_TABLE_NAME,
        new TableIndex({
          name: 'IDX_NAME',
          columnNames: ['name'],
        }),
      );

      await queryRunner.commitTransaction();
    } catch (error) {
      this.ctx.logMigrations &&
        console.error(
          `Transaction failed [ensureMigrationTableExists]` + `, rolling back:`,
          error,
        );
      await queryRunner.rollbackTransaction();
    } finally {
      await queryRunner.release();
    }

    //#endregion
  }
  //#endregion

  //#region methods & getters / log select all
  private async logSelectALl(name: string, queryRunner: QueryRunner) {
    //#region @websqlFunc
    console.log(
      name,
      (
        await queryRunner.query(
          `SELECT * FROM ${TAON_MIGRATION_META_TABLE_NAME} WHERE context = $1`,
          [this.ctx.contextName],
        )
      ).map(m => m.name),
    );
    //#endregion
  }

  async revertMigrationNodeJS(opt?: { timestamp?: number; all?: boolean }) {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    opt = opt || {};
    const { timestamp, all } = opt;

    if (timestamp && !UtilsMigrations.isValidTimestamp(timestamp)) {
      Helpers.throwError(
        `Invalid timestamp provided for migration revert: ${timestamp}`,
      );
    }

    // Get all migration class functions and reverse the order
    const migrationsClassFns: Function[] = this.ctx
      .getClassFunByArr(Models.ClassType.MIGRATION)
      .reverse();

    // Filter migrations that need to be reverted
    const migrationClassesInstancesToRevert: TaonBaseMigration[] =
      migrationsClassFns
        .map(classFn => {
          if (!all) {
            const timestampFromClassName = Number(
              UtilsMigrations.getTimestampFromClassName(
                ClassHelpers.getName(classFn),
              ),
            );

            if (timestampFromClassName <= timestamp) {
              // this.ctx.logMigrations &&
              //   console.log(
              //     `Stopping migration filter at: ${ClassHelpers.getName(classFn)} ` +
              //       `with timestamp ${timestampFromClassName}`,
              //   );
              return null;
            }
          }

          return this.ctx.getInstanceBy(classFn as any) as any;
        })
        .filter(f => !!f)
        .map(f => f as TaonBaseMigration)
        .filter(migrationInstance => migrationInstance.isReadyToRun());

    const queryRunner = this.ctx.connection.createQueryRunner();
    await queryRunner.connect();

    let ok = true;
    try {
      await queryRunner.startTransaction();

      // Fetch applied migrations from the database
      const appliedMigrationsForContext = await queryRunner.query(
        `SELECT name FROM ${TAON_MIGRATION_META_TABLE_NAME}
         WHERE status = $1 AND context = $2`,
        [this.MIGRATION_STATUS_COMPLETED, this.ctx.contextName],
      );

      const appliedMigrationsForContextNames = all
        ? []
        : appliedMigrationsForContext.map(m => m.name);
      // console.log({ appliedMigrationsForContextNames });

      for (const migrationClassInstance of migrationClassesInstancesToRevert) {
        const migrationName = ClassHelpers.getName(migrationClassInstance);

        if (!appliedMigrationsForContextNames.includes(migrationName)) {
          this.ctx.logMigrations &&
            console.warn(
              `Skipping migration not marked as applied: ${migrationName}`,
            );
          continue;
        }

        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'reg' + 'ion'} ${migrationName}`,
          );

        this.ctx.logMigrations &&
          console.log(
            `Reverting migration: ${migrationName} , context: ${this.ctx.contextName}`,
          );
        await migrationClassInstance.down(queryRunner);

        // Remove the reverted migration from the tracking table
        await queryRunner.query(
          `DELETE FROM ${TAON_MIGRATION_META_TABLE_NAME} WHERE name = $1`,
          [migrationName],
        );

        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'end' + 'reg' + 'ion'} ${migrationName}`,
          );
      }

      await queryRunner.commitTransaction();
      this.ctx.logMigrations &&
        console.log(
          `Migrations successfully reverted ` +
            `to the specified timestamp ${timestamp} .`,
        );
    } catch (error) {
      ok = false;
      this.ctx.logMigrations &&
        console.error('Transaction failed, rolling back:', error);
      await queryRunner.rollbackTransaction();
    } finally {
      await queryRunner.release();
    }
    if (!ok) {
      throw `[taon][revertMigrationToTimestamp] Transaction failed`;
    }

    //#endregion
  }
  //#endregion

  //#region methods & getters / clear migration table
  async clearMigrationTable() {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const queryRunner = this.ctx.connection.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let ok = true;
    try {
      await queryRunner.clearTable(TAON_MIGRATION_META_TABLE_NAME);
      await queryRunner.commitTransaction();
    } catch (error) {
      ok = false;
      this.ctx.logMigrations &&
        console.error('Transaction failed, rolling back:', error);
      await queryRunner.rollbackTransaction();
    } finally {
      await queryRunner.release();
    }
    if (!ok) {
      throw `[taon][clearMigrationTable] Transaction failed`;
    }
    //#endregion
  }
  //#endregion

  //#region methods & getters / mark all migrations as applied
  async markAllMigrationsAsApplied() {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const migrationsClassFns: Function[] = this.ctx.getClassFunByArr(
      Models.ClassType.MIGRATION,
    );

    const migrationClassesInstances: TaonBaseMigration[] = migrationsClassFns
      .map(classFn => this.ctx.getInstanceBy(classFn as any))
      .map(f => f as TaonBaseMigration)
      .filter(migrationInstance => migrationInstance.isReadyToRun());

    const queryRunner = this.ctx.connection.createQueryRunner();
    await queryRunner.connect();

    try {
      await queryRunner.startTransaction();

      // Fetch already applied migrations from the database
      const allMigrationsInDb = await queryRunner.query(
        `SELECT name FROM ${TAON_MIGRATION_META_TABLE_NAME}`,
      );

      const allMigrationInDBNames = allMigrationsInDb.map(m => m.name);

      for (const instance of migrationClassesInstances) {
        const migrationName = ClassHelpers.getName(instance);

        if (allMigrationInDBNames.includes(migrationName)) {
          this.ctx.logMigrations &&
            console.log(`Skipping already applied migration: ${migrationName}`);
          continue;
        }

        this.ctx.logMigrations &&
          console.log(`Marking migration as applied: ${migrationName}`);

        // Insert migration as 'complete' without running
        await queryRunner.query(
          `INSERT INTO ${TAON_MIGRATION_META_TABLE_NAME} (name, status, context, applied_at) ` +
            `VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`,
          [
            migrationName,
            this.MIGRATION_STATUS_COMPLETED,
            instance.ctx.contextName,
          ],
        );
      }

      // update all pending migrations to completed
      await queryRunner.query(
        `UPDATE ${TAON_MIGRATION_META_TABLE_NAME}
         SET status = $1, applied_at = CURRENT_TIMESTAMP
         WHERE status = $2`,
        [this.MIGRATION_STATUS_COMPLETED, this.MIGRATION_STATUS_PENDING],
      );

      await queryRunner.commitTransaction();
      this.ctx.logMigrations &&
        console.log('All migrations marked as applied.');
    } catch (error) {
      this.ctx.logMigrations &&
        console.error(
          'Failed to mark all migrations as applied, rolling back:',
          error,
        );
      await queryRunner.rollbackTransaction();
    } finally {
      await queryRunner.release();
    }
    //#endregion
  }
  //#endregion

  //#region methods & getters / run all migrations
  /**
   * Obviously when empty db - it will run all migrations
   */
  async runAllNotCompletedMigrations() {
    //#region @websqlFunc
    if (this.ctx.isRemoteHost || !this.ctx.connection) {
      return;
    }
    const migrationsClassFns: Function[] = this.ctx.getClassFunByArr(
      Models.ClassType.MIGRATION,
    );

    // console.log({
    //   migrationClassesALl: migrationsClassFns.map(f => ClassHelpers.getName(f)),
    // });

    const migrationClassesInstances: TaonBaseMigration[] = migrationsClassFns
      .map(classFn => this.ctx.getInstanceBy(classFn as any))
      .map(f => f as TaonBaseMigration)
      .filter(migrationInstance => migrationInstance.isReadyToRun());

    // console.log({
    //   migrationClassesInstances: migrationsClassFns.map(f =>
    //     ClassHelpers.getName(f),
    //   ),
    // });

    const queryRunner = this.ctx.connection.createQueryRunner();
    await queryRunner.connect();
    let ok = true;
    try {
      await queryRunner.startTransaction();

      // Check if the migrations table exists
      // TODO: Implement check for migrations table existence here

      // Fetch applied migrations from the database
      const appliedMigrationsForContext = await queryRunner.query(
        `SELECT name, status FROM ${TAON_MIGRATION_META_TABLE_NAME} ` +
          `WHERE context = $1`,
        [this.ctx.contextName],
      );

      //#region check and update pending migrations
      const pendingMigrationsForContext = appliedMigrationsForContext.filter(
        m => m.status === this.MIGRATION_STATUS_PENDING,
      );

      // Run pending migrations first
      for (const pendingContextMigration of pendingMigrationsForContext) {
        const migrationInstance = migrationClassesInstances.find(
          instance =>
            ClassHelpers.getName(instance) === pendingContextMigration.name,
        );

        if (!migrationInstance) {
          this.ctx.logMigrations &&
            console.warn(
              `Pending migration ${pendingContextMigration.name} not found in loaded migrations.`,
            );
          continue;
        }

        const migrationName = ClassHelpers.getName(migrationInstance);

        this.ctx.logMigrations &&
          console.log(
            `Completing pending migration: ${pendingContextMigration.name}`,
          );
        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'reg' + 'ion'} ${migrationName}`,
          );
        await migrationInstance.up(queryRunner);

        // Update migration status to 'complete'
        await queryRunner.query(
          `UPDATE ${TAON_MIGRATION_META_TABLE_NAME}
           SET status = $1, applied_at = CURRENT_TIMESTAMP
           WHERE name = $2`,
          [this.MIGRATION_STATUS_COMPLETED, pendingContextMigration.name],
        );

        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'end' + 'reg' + 'ion'} ${migrationName}`,
          );
      }
      //#endregion

      //#region run new migrations
      for (const instance of migrationClassesInstances) {
        const migrationName = ClassHelpers.getName(instance);

        if (appliedMigrationsForContext.some(m => m.name === migrationName)) {
          this.ctx.logMigrations &&
            console.log(`Skipping already applied migration: ${migrationName}`);
          continue;
        }

        this.ctx.logMigrations &&
          console.log(`Applying new migration: ${migrationName}`);

        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'reg' + 'ion'} ${migrationName}`,
          );

        // Insert migration as 'pending' before execution
        await queryRunner.query(
          `INSERT INTO ${TAON_MIGRATION_META_TABLE_NAME} (name, status, context, applied_at) ` +
            `VALUES ($1, $2, $3, NULL)`,
          [migrationName, this.MIGRATION_STATUS_PENDING, this.ctx.contextName],
        );

        try {
          // Apply migration

          await instance.up(queryRunner);

          // Update migration to 'complete' after successful execution
          await queryRunner.query(
            `UPDATE ${TAON_MIGRATION_META_TABLE_NAME} ` +
              `SET status = '${this.MIGRATION_STATUS_COMPLETED}', applied_at = CURRENT_TIMESTAMP ` +
              `WHERE name = $1`,
            [migrationName],
          );
          this.ctx.isOnlyGatheringSQLFromMigraitons &&
            console.log(
              `${CoreModels.queryExtract} -- #${'end' + 'reg' + 'ion'} ${migrationName}`,
            );
        } catch (error) {
          this.ctx.logMigrations &&
            console.error(`Failed to apply migration: ${migrationName}`, error);

          // Rollback pending migration entry
          await queryRunner.query(
            `DELETE FROM ${TAON_MIGRATION_META_TABLE_NAME} WHERE name = $1`,
            [migrationName],
          );

          throw error; // Rethrow to ensure the transaction is rolled back
        }
      }

      //#endregion

      await queryRunner.commitTransaction();
    } catch (error) {
      ok = false;
      this.ctx.logMigrations &&
        console.error('Transaction failed, rolling back:', error);
      await queryRunner.rollbackTransaction();
    } finally {
      await queryRunner.release();
    }
    if (!ok) {
      throw `[taon][runAllNotCompletedMigrations] Transaction failed`;
    }
    //#endregion
  }
  //#endregion

  //#region methods / Cloudflare SQL migrations

  // private parseMigrationSql(value: string | null): TaonMigrationSqlStatement[] {
  //   if (value === null || value === undefined)
  //     throw new Error('Missing migration SQL');
  //   const statements = JSON.parse(value);
  //   if (
  //     !Array.isArray(statements) ||
  //     !statements.every(
  //       s =>
  //         s &&
  //         typeof s.sql === 'string' &&
  //         s.sql.trim() &&
  //         (s.parameters === undefined ||
  //           (Array.isArray(s.parameters) &&
  //             s.parameters.every(
  //               p =>
  //                 p === null ||
  //                 typeof p === 'string' ||
  //                 (typeof p === 'number' && Number.isFinite(p)),
  //             ))),
  //     )
  //   ) {
  //     throw new Error('Invalid migration SQL format');
  //   }
  //   return statements;
  // }

  // async runCloudflareSqlMigration(
  //   name: string,
  //   up: TaonMigrationSqlStatement[],
  //   down: TaonMigrationSqlStatement[],
  // ): Promise<void> {
  //   const upSql = JSON.stringify(up);
  //   const downSql = JSON.stringify(down);
  //   this.parseMigrationSql(upSql);
  //   this.parseMigrationSql(downSql);
  //   await this.ctx.D1.batch([
  //     this.ctx.D1.prepare(
  //       `INSERT INTO ${TAON_MIGRATION_META_TABLE_NAME}
  //       (name, context, status, applied_at, up_sql, down_sql)
  //       VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?, ?)`,
  //     ).bind(
  //       name,
  //       this.ctx.contextName,
  //       this.MIGRATION_STATUS_COMPLETED,
  //       upSql,
  //       downSql,
  //     ),
  //     ...up.map(s => this.ctx.D1.prepare(s.sql).bind(...(s.parameters ?? []))),
  //   ]);
  // }

  // async revertCloudflareSqlMigrations(timestamp: number): Promise<void> {
  //   if (!UtilsMigrations.isValidTimestamp(timestamp)) {
  //     throw new Error('Invalid migration timestamp');
  //   }

  //   if (!this.ctx.connection) throw new Error('Missing database connection');
  //   const runner = this.ctx.connection.createQueryRunner();
  //   try {
  //     await runner.connect();
  //     const rows = await runner.query(
  //       `SELECT id, name, down_sql FROM ${TAON_MIGRATION_META_TABLE_NAME}
  //        WHERE context = $1 AND status = $2 ORDER BY id DESC`,
  //       [this.ctx.contextName, this.MIGRATION_STATUS_COMPLETED],
  //     );
  //     const migrations = rows
  //       .filter(row => {
  //         const ts = Number(
  //           UtilsMigrations.getTimestampFromClassName(row.name),
  //         );
  //         if (!UtilsMigrations.isValidTimestamp(ts))
  //           throw new Error(`Invalid migration name: ${row.name}`);
  //         return ts > timestamp;
  //       })
  //       .map(row => ({
  //         ...row,
  //         statements: this.parseMigrationSql(row.down_sql),
  //       }));
  //     for (const migration of migrations) {
  //       await this.ctx.D1.batch([
  //         ...migration.statements.map(s =>
  //           this.ctx.D1.prepare(s.sql).bind(...(s.parameters ?? [])),
  //         ),
  //         this.ctx.D1.prepare(
  //           `DELETE FROM ${TAON_MIGRATION_META_TABLE_NAME} WHERE id = ? AND context = ?`,
  //         ).bind(migration.id, this.ctx.contextName),
  //       ]);
  //     }
  //   } finally {
  //     await runner.release();
  //   }
  // }
  //#endregion
}
