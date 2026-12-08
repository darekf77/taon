//#region imports
import { QueryRunner } from 'taon-typeorm/src';
import { CoreModels, UtilsOs } from 'tnp-core/src';

import type { TaonBaseMigration } from '../base-classes/base-migration';
import { TAON_MIGRATION_META_TABLE_NAME } from '../constants';
import { ClassHelpers } from '../helpers/class-helpers';
import { Models } from '../models';
import {
  ContextDbMigration,
  ContextDbMigrationProgressCallback,
} from '../models-app-state-migrations';

import { ContextDbMigrationsAbstractBackend } from './context-db-migrations-abstract-backend';
//#endregion

export class ContextDbMigrationsAppTaonCloudBackend extends ContextDbMigrationsAbstractBackend {
  readonly strategy = 'app-taon-cloud' as const;

  //#region migration class instances

  protected getMigrationClassInstances(): TaonBaseMigration[] {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return [];
    }

    const migrationsClassFns: Function[] = this.ctx.getClassFunByArr(
      Models.ClassType.MIGRATION,
    );

    return migrationsClassFns
      .map(classFn => this.ctx.getInstanceBy(classFn as any))
      .map(instance => instance as TaonBaseMigration)
      .filter(instance => instance.isReadyToRun());
    //#endregion
  }

  //#endregion

  //#region migration class map

  protected getMigrationClassMap(): Map<string, TaonBaseMigration> {
    //#region @websqlFunc
    return new Map(
      this.getMigrationClassInstances().map(instance => [
        ClassHelpers.getName(instance),
        instance,
      ]),
    );
    //#endregion
  }

  //#endregion

  //#region get migration class instance

  protected getMigrationClassInstance(name: string): TaonBaseMigration {
    //#region @websqlFunc
    const instance = this.getMigrationClassMap().get(name);

    if (!instance) {
      throw new Error(
        `Migration class "${name}" is not available or not ready to run`,
      );
    }

    return instance;
    //#endregion
  }

  //#endregion

  //#region get registered migrations

  protected async getRegisteredMigrations(): Promise<ContextDbMigration[]> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return [];
    }

    return this.withQueryRunner(async queryRunner => {
      return (await queryRunner.query(
        `SELECT *
           FROM ${TAON_MIGRATION_META_TABLE_NAME}
           WHERE context = $1`,
        [this.contextName],
      )) as ContextDbMigration[];
    }, false);
    //#endregion
  }

  //#endregion

  //#region get migrations

  async getMigrations(): Promise<ContextDbMigration[]> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return [];
    }

    const registeredMigrations = await this.getRegisteredMigrations();

    const migrationsMap = new Map(
      registeredMigrations.map(migration => [migration.name, migration]),
    );

    for (const instance of this.getMigrationClassInstances()) {
      const name = ClassHelpers.getName(instance);

      if (migrationsMap.has(name)) {
        continue;
      }

      migrationsMap.set(name, {
        id: 0,
        name,
        context: this.contextName,
        status: this.MIGRATION_STATUS_PENDING,
        applied_at: null,
        up_sql: null,
        down_sql: null,
      });
    }

    return this.sortMigrations([...migrationsMap.values()]);
    //#endregion
  }

  //#endregion

  //#region mark all migrations as applied

  async markAllMigrationsAsApplied(): Promise<void> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return;
    }

    const instances = this.getMigrationClassInstances();

    await this.withQueryRunner(async queryRunner => {
      const registeredMigrations: ContextDbMigration[] =
        await queryRunner.query(
          `SELECT *
           FROM ${TAON_MIGRATION_META_TABLE_NAME}
           WHERE context = $1`,
          [this.contextName],
        );

      const registeredNames = new Set(
        registeredMigrations.map(migration => migration.name),
      );

      for (const instance of instances) {
        const name = ClassHelpers.getName(instance);

        if (registeredNames.has(name)) {
          continue;
        }

        await queryRunner.query(
          `INSERT INTO ${TAON_MIGRATION_META_TABLE_NAME}
           (name, status, context, applied_at)
           VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`,
          [name, this.MIGRATION_STATUS_COMPLETED, this.contextName],
        );

        this.ctx.logMigrations &&
          console.log(`Marked migration as applied: ${name}`);
      }

      await queryRunner.query(
        `UPDATE ${TAON_MIGRATION_META_TABLE_NAME}
         SET status = $1, applied_at = CURRENT_TIMESTAMP
         WHERE context = $2 AND status = $3`,
        [
          this.MIGRATION_STATUS_COMPLETED,
          this.contextName,
          this.MIGRATION_STATUS_PENDING,
        ],
      );
    });

    this.ctx.logMigrations &&
      console.log(`All migrations marked as applied for ${this.contextName}`);
    //#endregion
  }

  //#endregion

  //#region run all not completed migrations

  async runAllNotCompletedMigrations(
    onProgress?: ContextDbMigrationProgressCallback,
  ): Promise<string[]> {
    //#region @websqlFunc
    if (!this.hasLocalConnection) {
      return [];
    }

    const availableClasses = this.getMigrationClassMap();
    const allNodeJSMigrations = await this.getMigrations();

    const migrations = this.sortMigrations(
      allNodeJSMigrations.filter(migration => {
        if (migration.status !== this.MIGRATION_STATUS_PENDING) {
          return false;
        }

        if (!availableClasses.has(migration.name)) {
          this.ctx.logMigrations &&
            console.warn(
              `Pending migration "${migration.name}" ` +
                `is not available or not ready to run`,
            );

          return false;
        }

        return true;
      }),
      'up',
    );

    return await this.executeMigrations(migrations, 'up', onProgress);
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
    if (!this.hasLocalConnection) {
      return [];
    }

    const instances = this.getMigrationClassMap();

    for (const migration of migrations) {
      if (!instances.has(migration.name)) {
        throw new Error(
          `Migration class "${migration.name}" ` +
            `is not available or not ready to run`,
        );
      }
    }

    return await super.executeMigrations(migrations, direction, onProgress);
    //#endregion
  }

  //#endregion

  //#region execute migration up

  protected async executeMigrationUp(
    migration: ContextDbMigration,
  ): Promise<void> {
    //#region @websqlFunc
    await this.executeMigrationClass(migration, 'up');
    //#endregion
  }

  //#endregion

  //#region execute migration down

  protected async executeMigrationDown(
    migration: ContextDbMigration,
  ): Promise<void> {
    //#region @websqlFunc
    await this.executeMigrationClass(migration, 'down');
    //#endregion
  }

  //#endregion

  //#region execute migration class

  protected async executeMigrationClass(
    migration: ContextDbMigration,
    direction: 'up' | 'down',
  ): Promise<void> {
    //#region @websqlFunc
    const instance = this.getMigrationClassInstance(migration.name);

    const migrationName = ClassHelpers.getName(instance);

    if (migration.context !== this.contextName) {
      throw new Error(
        `Migration "${migrationName}" belongs to another context`,
      );
    }

    await this.withQueryRunner(async queryRunner => {
      this.ctx.logMigrations &&
        console.info(
          `${direction.toUpperCase()} migration ${ClassHelpers.getName(instance)}`,
        );

      this.ctx.isOnlyGatheringSQLFromMigraitons &&
        console.log(
          `${CoreModels.queryExtract} -- #${'reg' + 'ion'} ${migrationName}`,
        );

      try {
        if (direction === 'up') {
          await this.applyMigrationClass(migration, instance, queryRunner);
        } else {
          await this.revertMigrationClass(migration, instance, queryRunner);
        }
      } finally {
        this.ctx.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'end' + 'reg' + 'ion'} ${migrationName}`,
          );
      }
    });
    //#endregion
  }

  //#endregion

  //#region apply migration class

  protected async applyMigrationClass(
    migration: ContextDbMigration,
    instance: TaonBaseMigration,
    queryRunner: QueryRunner,
  ): Promise<void> {
    //#region @websqlFunc
    const migrationName = migration.name;

    if (migration.status !== this.MIGRATION_STATUS_PENDING) {
      throw new Error(`Migration "${migrationName}" is not pending`);
    }

    const registeredMigrations: ContextDbMigration[] = await queryRunner.query(
      `SELECT *
         FROM ${TAON_MIGRATION_META_TABLE_NAME}
         WHERE name = $1 AND context = $2`,
      [migrationName, this.contextName],
    );

    const registeredMigration = registeredMigrations[0];

    if (registeredMigration?.status === this.MIGRATION_STATUS_COMPLETED) {
      throw new Error(`Migration "${migrationName}" is already applied`);
    }

    if (!registeredMigration) {
      this.ctx.logMigrations &&
        console.log(`Applying new migration: ${migrationName}`);

      await queryRunner.query(
        `INSERT INTO ${TAON_MIGRATION_META_TABLE_NAME}
         (name, status, context, applied_at)
         VALUES ($1, $2, $3, NULL)`,
        [migrationName, this.MIGRATION_STATUS_PENDING, this.contextName],
      );
    } else {
      this.ctx.logMigrations &&
        console.log(`Completing pending migration: ${migrationName}`);
    }

    await instance.up(queryRunner);

    await queryRunner.query(
      `UPDATE ${TAON_MIGRATION_META_TABLE_NAME}
       SET status = $1, applied_at = CURRENT_TIMESTAMP
       WHERE name = $2 AND context = $3`,
      [this.MIGRATION_STATUS_COMPLETED, migrationName, this.contextName],
    );
    //#endregion
  }

  //#endregion

  //#region revert migration class

  protected async revertMigrationClass(
    migration: ContextDbMigration,
    instance: TaonBaseMigration,
    queryRunner: QueryRunner,
  ): Promise<void> {
    //#region @websqlFunc
    const migrationName = migration.name;

    const registeredMigrations: ContextDbMigration[] = await queryRunner.query(
      `SELECT *
         FROM ${TAON_MIGRATION_META_TABLE_NAME}
         WHERE name = $1 AND context = $2`,
      [migrationName, this.contextName],
    );

    if (registeredMigrations[0]?.status !== this.MIGRATION_STATUS_COMPLETED) {
      throw new Error(`Migration "${migrationName}" is not applied`);
    }

    this.ctx.logMigrations &&
      console.log(
        `Reverting migration: ${migrationName}, ` +
          `context: ${this.contextName}`,
      );

    await instance.down(queryRunner);

    await queryRunner.query(
      `UPDATE ${TAON_MIGRATION_META_TABLE_NAME}
       SET status = $1, applied_at = NULL
       WHERE name = $2 AND context = $3`,
      [this.MIGRATION_STATUS_PENDING, migrationName, this.contextName],
    );
    //#endregion
  }

  //#endregion
}
