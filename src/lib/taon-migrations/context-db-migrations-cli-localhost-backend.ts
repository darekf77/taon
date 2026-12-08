//#region imports
import { Helpers, UtilsMigrations, path } from 'tnp-core/src';

import {
  onlyMigrationRevertToTimestampString,
  onlyMigrationRunString,
} from '../constants';

import { ContextDbMigrationsUtils } from './context-db-migrations.utils';
//#endregion

export class ContextDbMigrationsCliLocalhostBackend {
  //#region fields

  readonly strategy = 'cli-localhost' as const;

  //#endregion

  //#region constructor

  constructor(readonly cwd: string) {
    if (!cwd?.trim()) {
      throw new Error('Local project directory is required');
    }
  }

  //#endregion

  //#region run all not completed migrations

  async runAllNotCompletedMigrations(): Promise<void> {
    //#region @backendFunc
    const task = Helpers.actionStarted('Running migrations on localhost');

    this.execute(`--${onlyMigrationRunString}`);

    task.done();
    //#endregion
  }

  //#endregion

  //#region revert migrations

  async revertMigrations(timestamp: number): Promise<void> {
    //#region @backendFunc
    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      throw new Error(`Invalid migration timestamp: ${timestamp}`);
    }

    const task = Helpers.actionStarted(
      `Reverting localhost migrations to ` +
        UtilsMigrations.formatTimestamp(timestamp),
    );

    this.execute(`--${onlyMigrationRevertToTimestampString}`, `${timestamp}`);

    task.done();
    //#endregion
  }

  //#endregion

  //#region get migration names

  getMigrationNames(migrationsDirectory: string): string[] {
    //#region @backendFunc
    const directory = path.resolve(this.cwd, migrationsDirectory);

    return Helpers.getFilesFrom(directory, {
      recursive: true,
    })
      .filter(file => file.endsWith('.ts'))
      .map(file => path.basename(file))
      .filter(
        name =>
          ContextDbMigrationsUtils.getMigrationTimestamp(name) !== undefined,
      );
    //#endregion
  }

  //#endregion

  //#region execute

  private execute(...args: string[]): void {
    //#region @backendFunc
    Helpers.run(['node', 'run.js', ...args].join(' '), {
      cwd: this.cwd,
      output: true,
      silence: false,
    }).sync();
    //#endregion
  }

  //#endregion
}
