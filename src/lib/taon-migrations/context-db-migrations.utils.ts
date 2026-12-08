//#region imports
import { Helpers, UtilsCloudflare, UtilsMigrations, _ } from 'tnp-core/src';

import {
  TAON_MIGRATION_META_TABLE_NAME,
  TaonCloudflareDeploymentTableName,
} from '../constants';
import { Models } from '../models';
import {
  MigrationPlan,
  MigrationRegion,
  RemoteMigration,
  MigrationToRevert,
  WranglerQueryResult,
  WranglerD1Result,
  RemoteMigrationWithUpSql,
  MigrationTimestampOption,
} from '../models-app-state-migrations';

//#endregion

export namespace ContextDbMigrationsUtils {
  //#region prepare pending migration sql
  /**
   * For a pending migration, remove the initial migration-meta INSERT.
   *
   * The row already exists remotely.
   * Keep the final UPDATE that marks it completed.
   */
  export const preparePendingMigrationSql = (sql: string): string => {
    const lines = sql.split('\n');

    let removed = 0;

    const result = lines.filter(line => {
      const isMigrationInsert =
        /^\s*INSERT\s+INTO\s+["'`]?TAON_MIGRATION_META["'`]?\s*\(/i.test(line);

      if (isMigrationInsert) {
        removed++;
        return false;
      }

      return true;
    });

    if (removed !== 1) {
      throw new Error(
        `Expected one migration metadata INSERT, found ${removed}`,
      );
    }

    return result.join('\n').trim();
  };
  //#endregion

  //#region get revert sql up to timestamp
  export const getMigrationsToRevertSqlUpToTimestamp = (
    contextName: string,
    timestamp: number,
  ): string => {
    //#region @backendFunc
    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      throw new Error(`Invalid migration timestamp: ${timestamp}`);
    }

    const timestampExpression = `
    CAST(SUBSTR("name", LENGTH("context") + 2, 13) AS INTEGER)
  `.trim();

    return `
SELECT
  "id",
  "name",
  "down_sql",
  "applied_at"
FROM "${TAON_MIGRATION_META_TABLE_NAME}"
WHERE
  "context" = ${toSqlString(contextName)}
  AND "status" = 'completed'
  AND ${timestampExpression} > ${timestamp}
ORDER BY
  ${timestampExpression} DESC,
  "id" DESC;
`.trim();
    //#endregion
  };
  //#endregion

  //#region get revert sql data

  export const getRevertSql = async (
    contextName: string,
    timestamp: number,
    cwdWorker: string,
  ): Promise<string> => {
    //#region @backendFunc
    //#region @esmRemove
    const response = await UtilsCloudflare.executeWranglerQuery<
      WranglerQueryResult<MigrationToRevert>[]
    >(getMigrationsToRevertSqlUpToTimestamp(contextName, timestamp), cwdWorker);

    if (
      !Array.isArray(response) ||
      !response.length ||
      response.some(result => !result.success)
    ) {
      throw new Error('Failed to fetch migrations to revert');
    }

    const migrations = response
      .flatMap(result => result.results)
      .map(migration => {
        const migrationTimestamp = getMigrationTimestamp(migration.name);

        if (migrationTimestamp === undefined) {
          throw new Error(`Invalid migration timestamp: ${migration.name}`);
        }

        return {
          ...migration,
          timestamp: migrationTimestamp,
        };
      })
      .filter(migration => migration.timestamp > timestamp)
      .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id);

    return migrations
      .map(migration => {
        if (migration.down_sql == null) {
          throw new Error(`Missing down SQL for migration: ${migration.name}`);
        }

        if (!Number.isSafeInteger(migration.id)) {
          throw new Error(`Invalid migration ID: ${migration.id}`);
        }

        const sql = migration.down_sql.trim();

        return `
${sql}
${sql && !sql.endsWith(';') ? ';' : ''}

UPDATE "${TAON_MIGRATION_META_TABLE_NAME}"
SET
  "status" = 'pending',
  "applied_at" = NULL
WHERE
  "id" = ${migration.id}
  AND "context" = ${toSqlString(contextName)};
`.trim();
      })
      .join('\n\n');
    //#endregion
    return void 0 as any;
    //#endregion
  };

  //#endregion

  //#region get remote migrations
  export async function getRemoteMigrations(options: {
    cwdWorker: string;
    contextName?: string;
  }): Promise<RemoteMigration[]> {
    //#region @backendFunc
    //#region @esmRemove
    const { cwdWorker, contextName } = options;

    const query = `
  SELECT *
  FROM "${TAON_MIGRATION_META_TABLE_NAME}"
  ${contextName ? `WHERE "context" = ${toSqlString(contextName)}` : ''}
  ORDER BY "id"
`.trim();

    let response: WranglerD1Result[] = void 0 as any;
    try {
      response = await UtilsCloudflare.executeWranglerQuery<WranglerD1Result[]>(
        query,
        cwdWorker,
      );
    } catch (error) {
      const notDepoyed = `Couldn't find an auto-provisioned D1`;
      if (error instanceof Error && error.message?.includes(notDepoyed)) {
        Helpers.info(`Worker is not deployed yet`);
        return [];
      }
      console.error(error);
      Helpers.error(`Failed deployment`, false, true);
    }

    if (!Array.isArray(response) || response.length !== 1) {
      throw new Error('Unexpected Wrangler D1 response');
    }

    const first = response[0];

    if (!first.success) {
      throw new Error(first.error || 'Remote D1 query failed');
    }

    const migrations = first.results || [];

    Helpers.logInfo(`

    Remote migrations length: ${migrations.length}

    `);

    for (const migration of migrations) {
      if (migration.status !== 'pending' && migration.status !== 'completed') {
        throw new Error(
          `Unknown migration status "${migration.status}" for ${migration.name}`,
        );
      }
    }

    return migrations;
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region get up and down migration sql
  export const getUpDownUpdateSQL = (
    contextName: string,
    upCode: MigrationRegion[],
    downCode: MigrationRegion[],
  ): string => {
    //#region @backendFunc
    const toSqlString = (value: string | null): string => {
      return value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`;
    };

    const upMap = new Map(upCode.map(({ name, sql }) => [name, sql]));
    const downMap = new Map(downCode.map(({ name, sql }) => [name, sql]));

    const names = new Set([...upMap.keys(), ...downMap.keys()]);

    return [...names]
      .map(name => {
        const up = upMap.get(name) ?? null;
        const down = downMap.get(name) ?? null;

        return `
UPDATE "${TAON_MIGRATION_META_TABLE_NAME}"
SET
  "up_sql" = ${toSqlString(up)},
  "down_sql" = ${toSqlString(down)}
WHERE
  "name" = ${toSqlString(name)}
  AND "context" = ${toSqlString(contextName)};
`.trim();
      })
      .join('\n\n');
    //#endregion
  };
  //#endregion

  //#region get SQL for deployment
  export function getSqlFor(
    sql: string,
    mode: Models.DBRecreateMode,
    contextName: string,
    remoteMigrations: RemoteMigration[] = [],
  ): MigrationPlan {
    //#region @backendFunc
    //#region @esmRemove
    const { schemaSql, migrations } = splitMigrationSql(sql, contextName);

    const pending: string[] = [];
    const newMigrations: string[] = [];
    const skipped: string[] = [];

    const pendingSql: string[] = [];
    const newSql: string[] = [];

    const remoteByName = new Map(remoteMigrations.map(m => [m.name, m]));

    if (mode === Models.DBRecreateMode.DROP_DB__RUN_MIGRATIONS) {
      return {
        sql:
          [schemaSql, ...migrations.map(m => m.sql)]
            .filter(Boolean)
            .join('\n\n')
            .trim() + '\n',
        pending,
        newMigrations: migrations.map(m => m.name),
        skipped,
      };
    }

    if (mode !== Models.DBRecreateMode.PRESERVE_DATA__RUN_MIGRATIONS) {
      throw new Error(`Unsupported DB recreate mode: ${mode}`);
    }

    for (const migration of migrations) {
      const remote = remoteByName.get(migration.name);

      if (remote?.status === 'completed') {
        skipped.push(migration.name);
        continue;
      }

      if (remote?.status === 'pending') {
        pending.push(migration.name);
        pendingSql.push(preparePendingMigrationSql(migration.sql));
        continue;
      }

      newMigrations.push(migration.name);
      newSql.push(migration.sql);
    }

    // Match ContextDbMigrations:
    // pending migrations first, then new migrations.
    const finalSql = [...pendingSql, ...newSql]
      .filter(Boolean)
      .join('\n\n')
      .trim();

    return {
      sql: finalSql ? finalSql + '\n' : '',
      pending,
      newMigrations,
      skipped,
    };
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region prepare remote deployment SQL
  export async function prepareRemoteDeploymentSql(options: {
    mode: Models.DBRecreateMode;
    sql: string;
    cwdWorker: string;
    contextName: string;
  }): Promise<MigrationPlan> {
    //#region @backendFunc
    //#region @esmRemove
    const { mode, sql, cwdWorker, contextName } = options;

    if (mode === Models.DBRecreateMode.DROP_DB__RUN_MIGRATIONS) {
      return getSqlFor(sql, mode, contextName);
    }

    const remoteMigrations = await getRemoteMigrations({
      cwdWorker,
      contextName,
    });

    return getSqlFor(sql, mode, contextName, remoteMigrations);
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region split migration sql
  export function splitMigrationSql(
    sql: string,
    context: string,
  ): {
    schemaSql: string;
    migrations: MigrationRegion[];
  } {
    //#region @backendFunc
    //#region @esmRemove
    const lines = sql.replace(/\r\n?/g, '\n').split('\n');

    const schemaLines: string[] = [];
    const migrations: MigrationRegion[] = [];

    const regionStack: {
      name: string;
      lines: string[];
    }[] = [];

    const startRegion = new RegExp(`^\\s*--\\s*#reg` + `ion\\s+(.+?)\\s*$`);
    const endRegion = new RegExp(
      `^\\s*--\\s*#end` + `reg` + `ion(?:\\s+(.+?))?\\s*$`,
    );

    let foundContext = false;

    for (const line of lines) {
      const start = line.match(startRegion);
      const end = line.match(endRegion);

      if (start) {
        const name = start[1].trim();

        if (regionStack.length >= 2) {
          throw new Error(`Nested SQL migration: ${name}`);
        }

        regionStack.push({
          name,
          lines: [],
        });

        if (regionStack.length === 1 && name === context) {
          if (foundContext) {
            throw new Error(`Duplicate SQL context region: ${context}`);
          }
          foundContext = true;
        }

        continue;
      }

      if (end) {
        if (regionStack.length === 0) {
          throw new Error('Unexpected SQL migration end region');
        }

        const region = regionStack.pop()!;
        const endName = end[1]?.trim();

        if (endName && endName !== region.name) {
          throw new Error(`SQL region mismatch: ${region.name} / ${endName}`);
        }

        // Level 2: migration belonging to requested context.
        if (regionStack.length === 1) {
          const parentContext = regionStack[0].name;

          if (parentContext === context) {
            if (migrations.some(m => m.name === region.name)) {
              throw new Error(`Duplicate migration region: ${region.name}`);
            }

            migrations.push({
              name: region.name,
              sql: region.lines.join('\n').trim(),
            });
          }

          continue;
        }

        // Level 1: context region.
        if (regionStack.length === 0) {
          if (region.name === context) {
            schemaLines.push(...region.lines);
          }

          continue;
        }
      }

      // SQL inside a migration.
      if (regionStack.length === 2) {
        regionStack[1].lines.push(line);
        continue;
      }

      // SQL directly inside a context (schema).
      if (regionStack.length === 1) {
        regionStack[0].lines.push(line);
        continue;
      }

      // Global schema SQL.
      schemaLines.push(line);
    }

    if (regionStack.length > 0) {
      throw new Error(
        `Unclosed SQL region: ${regionStack[regionStack.length - 1].name}`,
      );
    }

    return {
      schemaSql: schemaLines.join('\n').trim(),
      migrations,
    };
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region mark deployment as ready
  export async function markDeploymentAsReady(
    TAON_DEPLOYMENT_ID: string,
    cwdWorker: string,
  ): Promise<void> {
    //#region @backendFunc
    const task = Helpers.actionStarted(
      `Marking deployment ${TAON_DEPLOYMENT_ID} as ready.`,
    );
    await UtilsCloudflare.executeWranglerQuery(
      `
    CREATE TABLE IF NOT EXISTS ${TaonCloudflareDeploymentTableName} (
      deploymentVersion TEXT NOT NULL PRIMARY KEY
    );

    INSERT INTO ${TaonCloudflareDeploymentTableName} (deploymentVersion)
    VALUES ('${TAON_DEPLOYMENT_ID}')
    ON CONFLICT (deploymentVersion) DO NOTHING;
  `,
      cwdWorker,
    );
    task.done();
    //#endregion
  }
  //#endregion

  //#region to sql string
  export function toSqlString(value: string | null): string {
    //#region @backendFunc
    return value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`;
    //#endregion
  }
  //#endregion

  //#region is contexst db inited
  export const isContextDbInited = async (
    requiredTableNames: readonly string[],
    cwdWorker: string,
  ): Promise<boolean> => {
    //#region @backendFunc
    //#region @esmRemove
    try {
      const [result] = await UtilsCloudflare.executeWranglerQuery<
        { success: boolean; results?: { name: string }[] }[]
      >("SELECT name FROM sqlite_schema WHERE type = 'table'", cwdWorker);

      if (result?.success !== true || !Array.isArray(result.results)) {
        return false;
      }

      const existingTables = new Set(result.results.map(({ name }) => name));
      return requiredTableNames.every(name => existingTables.has(name));
    } catch {
      return false;
    }
    //#endregion
    return void 0 as any;
    //#endregion
  };
  //#endregion

  //#region remote run SQL
  export async function getRemoteRunSQL(
    cwdWorker: string,
    contextName: string,
  ): Promise<string> {
    //#region @backendFunc
    //#region @esmRemove
    const response = await UtilsCloudflare.executeWranglerQuery<
      WranglerQueryResult<RemoteMigrationWithUpSql>[]
    >(
      `
SELECT
  "id",
  "name",
  "context",
  "up_sql"
FROM "TAON_MIGRATION_META"
WHERE
  "status" = 'pending'
  AND "context" = ${toSqlString(contextName)};
`.trim(),
      cwdWorker,
    );

    if (
      !Array.isArray(response) ||
      !response.length ||
      response.some(result => !result.success)
    ) {
      throw new Error('Failed to fetch pending migrations');
    }

    const migrations = response.flatMap(result => result.results);

    for (const migration of migrations) {
      if (migration.up_sql == null) {
        throw new Error(`Missing up SQL for migration: ${migration.name}`);
      }

      if (!Number.isSafeInteger(migration.id)) {
        throw new Error(`Invalid migration ID: ${migration.id}`);
      }

      if (getMigrationTimestamp(migration.name) === undefined) {
        throw new Error(`Invalid migration timestamp: ${migration.name}`);
      }
    }

    migrations.sort((a, b) => {
      const timestampA = getMigrationTimestamp(a.name)!;
      const timestampB = getMigrationTimestamp(b.name)!;

      return timestampA - timestampB || a.id - b.id;
    });

    return migrations
      .map(migration => {
        const sql = migration.up_sql!.trim();

        return `
${sql}
${sql && !sql.endsWith(';') ? ';' : ''}

UPDATE "TAON_MIGRATION_META"
SET
  "status" = 'completed',
  "applied_at" = CURRENT_TIMESTAMP
WHERE "id" = ${migration.id};
`.trim();
      })
      .join('\n\n');
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region extract migration timestamp
  export function getMigrationTimestamp(name: string): number | undefined {
    //#region @backendFunc
    //#region @esmRemove
    const match = name.match(/\d{13}/);

    if (!match) {
      return;
    }

    const timestamp = Number(match[0]);

    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      return;
    }

    return timestamp;
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region get timestamp from arguments
  export function getTimestampFromArgs(
    timestampFromMigrations: number | string,
    firstArg: string,
    secondArg: string,
  ): number | undefined {
    //#region @backendFunc
    //#region @esmRemove
    const value =
      timestampFromMigrations ??
      (firstArg === 'localhost' ||
      !UtilsMigrations.isValidTimestamp(Number(firstArg))
        ? secondArg
        : firstArg);

    if (value === undefined || value === null || value === '') {
      return;
    }

    const timestamp = Number(value);

    if (!UtilsMigrations.isValidTimestamp(timestamp)) {
      throw new Error(`Invalid migration timestamp: ${value}`);
    }

    return timestamp;
    //#endregion
    return void 0 as any;
    //#endregion
  }
  //#endregion

  //#region create timestamp options
  export function getTimestampOptions(
    migrationNames: string[],
  ): MigrationTimestampOption[] {
    //#region @backendFunc
    const options = new Map<number, MigrationTimestampOption>();

    for (const migrationName of migrationNames) {
      const timestamp = getMigrationTimestamp(migrationName);

      if (timestamp === undefined) {
        continue;
      }

      const name = _.startCase(
        migrationName.replace(`${timestamp}`, '').replace(/\.ts$/, ''),
      );

      options.set(timestamp, {
        name:
          `(${timestamp}) ` +
          `${UtilsMigrations.formatTimestamp(timestamp)} ` +
          `[${name}]`,
        value: timestamp,
      });
    }

    return [...options.values()].sort((a, b) => b.value - a.value);
    //#endregion
  }
  //#endregion
}
