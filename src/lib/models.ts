import type { RequestHandler } from 'express';
import type { Application } from 'express';
import {
  HttpResponse,
  Ng2RestFetchRequestConfig,
  RestResponseWrapper,
} from 'ng2-rest/src';
import { Observable } from 'rxjs';
import { _ } from 'tnp-core/src';
import { CoreModels } from 'tnp-core/src';

import type { ControllerConfig } from './config/controller-config';
import type { MethodConfig } from './config/method-config';
import type { EndpointContext } from './endpoint-context';
import { ExpressRequest, ExpressResponse } from './express-types';
import { TaonUploadedFile } from './helpers/express-request-to-form-data';
import { Translation } from '@taon-dev/i18n/src';

// ! TODO make it as a nice way to wrap normal request
export class TaonRestResponseWrapper extends RestResponseWrapper {}

export const BaseTaonClassesNames = [
  'BaseCrudController',
  'BaseController',
  'BaseAbstractEntity',
  'BaseEntity',
  'BaseContext',
  'BaseCustomRepository',
  'BaseFileUploadMiddleware',
  'BaseMiddleware',
  'BaseClass',
  'BaseInjector',
  'BaseMigration',
  'BaseProvider',
  'BaseRepository',
  'BaseSubscriberForEntity',
  'BaseCliWorkerController',
  'PortsController',
  'PortsContext',
] as const;

export const TaonTempDatabasesFolder = 'databases';

export const TaonTempRoutesFolder = 'routes';

export namespace Models {
  export const DatabasesFolder = TaonTempDatabasesFolder;
  export type FrameworkMode =
    | 'backend-frontend(tcp+udp)'
    | 'backend-frontend(cloudflare)'
    | 'remote-backend(tcp+udp)'
    | 'backend-frontend(ipc-electron)'
    | 'backend-frontend(websql-electron)'
    | 'backend-frontend(websql)';

  //#region models / class types
  export enum ClassType {
    ENTITY = 'ENTITY',
    CONTROLLER = 'CONTROLLER',
    REPOSITORY = 'REPOSITORY',
    PROVIDER = 'PROVIDER',
    SUBSCRIBER = 'SUBSCRIBER',
    MIGRATION = 'MIGRATION',
    MIDDLEWARE = 'MIDDLEWARE',
  }

  export const ClassTypeKey = {
    [ClassType.ENTITY]: 'entities',
    [ClassType.CONTROLLER]: 'controllers',
    [ClassType.REPOSITORY]: 'repositories',
    [ClassType.PROVIDER]: 'providers',
    [ClassType.SUBSCRIBER]: 'subscribers',
    [ClassType.MIGRATION]: 'migrations',
    [ClassType.MIDDLEWARE]: 'middlewares',
  } as {
    [key in ClassType]: keyof ContextOptions<
      any,
      any,
      any,
      any,
      any,
      any,
      any,
      any
    >;
  };

  //#endregion

  //#region models / middleware type
  export type MiddlewareType = [Function, any[]];
  //#endregion

  //#region models / db recreate mode
  /**
   * DROP_DB__RUN_MIGRATIONS (default for development)
   * Drop all tables + recreate them + run migrations
   * synchronize: true , dropSchema: true
   * use migrations: true
   *
   * PRESERVE_DATA__RUN_MIGRATIONS (default for production)
   * Do not drop tables, only run migrations
   * synchronize: false, dropSchema: false
   * use migrations: true
   */
  export enum DBRecreateMode {
    DROP_DB__RUN_MIGRATIONS = 'DROP_DB__RUN_MIGRATIONS',
    PRESERVE_DATA__RUN_MIGRATIONS = 'PRESERVE_DATA__RUN_MIGRATIONS',
  }

  export type DBRecreateModeType = `${DBRecreateMode}`;
  //#endregion

  //#region models / database connection options
  export class DatabaseConfigTypeOrm {
    /**
     * database name
     */
    database?: string;

    /**
     * only for file base db: sqlite, sqljs
     */
    location?: string;

    synchronize: boolean;

    dropSchema: boolean;

    type?: CoreModels.DatabaseType;

    /**
     * Persists db on disk/local-storage if serverless db
     */
    autoSave?: boolean;

    /**
     * for websql db mode
     * true by default
     */
    useLocalForage?: boolean;

    logging: boolean;

    databasePort?: number;

    databaseHost?: string;

    databaseUsername?: string;

    databasePassword?: string;
  }
  //#endregion

  //#region models / database config
  export class KVDatabaseConfig {
    static from(
      databasePartialConfig: Partial<KVDatabaseConfig>,
    ): KVDatabaseConfig {
      return _.merge(new KVDatabaseConfig(), databasePartialConfig);
    }

    /**
     * json kv db location
     */
    declare dbLocationFn?: (options?: {
      port?: string | number;
      contextName?: string;
      baseLocation?: string;
      repositoryClassName?: string;
      cwd?: string;
      ctx?: EndpointContext;
    }) => string;
  }

  export class DatabaseConfig extends DatabaseConfigTypeOrm {
    /**
     * Default value 'DROP_ALL'.
     *
     * Tell framework what is happening with db
     * when context is starting.
     */
    public recreateMode?: DBRecreateModeType;

    static from(
      databasePartialConfig: Partial<
        Omit<
          DatabaseConfig,
          'synchronize' | 'dropSchema' | 'databaseConfigTypeORM'
        >
      >,
    ): DatabaseConfig {
      return _.merge(new DatabaseConfig(), databasePartialConfig);
    }

    get databaseConfigTypeORM(): DatabaseConfigTypeOrm {
      //#region @websqlFunc
      const result = _.cloneDeep(this) as DatabaseConfig;
      if (result.recreateMode) {
        if (result.recreateMode === 'DROP_DB__RUN_MIGRATIONS') {
          result.synchronize = true;
          result.dropSchema = true;
        } else if (result.recreateMode === 'PRESERVE_DATA__RUN_MIGRATIONS') {
          result.synchronize = false;
          result.dropSchema = false;
        }
      }
      delete result.recreateMode;

      return result as any;
      //#endregion
    }
  }
  //#endregion

  //#region models / session
  // export type ISession = {
  //   secret?: string;
  //   saveUninitialized?: boolean;
  //   /**
  //    * max age of session
  //    */
  //   cookieMaxAge?: number;
  //   secure?: boolean;
  //   resave?: boolean;
  // };
  //#endregion

  //#region models / context options
  export type ConnectionOptionsLogs = {
    http?: boolean;
    socketConnections?: boolean;
    realtime?: boolean;
    framework?: boolean;
    db?: boolean;
    migrations?: boolean;
    routes?: boolean;
  };
  export interface ContextOptions<
    CONTEXTS,
    CONTROLLERS,
    ENTITIES,
    REPOSITORIES,
    PROVIDERS,
    SUBSCRIBERS,
    MIGRATIONS,
    MIDDLEWARES,
  > {
    appId?: string;

    contextName: string;
    /**
     * if defined and different from contextName
     * - context will NOT be initialized
     */
    activeContext?: string | null;
    /**
     * IMPORTANT! provide full url that starts with http:// or https://
     * host/port for initing backend server
     */
    host?: string;

    /**
     * Needs to be specified in docker environment only
     */
    hostPortNumber?: number;
    /**
     * IMPORTANT! provide full url that starts with http:// or https://
     * frontend host only needed when we are
     * using withCredentials for fetch
     * and session cookie
     * or realtime communication
     */
    frontendHost?: string;

    /**
     * Needs to be specified in docker environment only
     */
    frontendHostPortNumber?: number;

    /**
     * User ipc for communication between BE/FE
     * when electron is used as a platform
     * Default: true
     */
    useIpcWhenElectron?: boolean;
    /**
     * taon contexts here
     * (module like structure)
     */
    contexts?: CONTEXTS;
    /**
     * taon controller here
     * (glue between frontend and backend)
     */
    controllers?: CONTROLLERS;
    /**
     * taon entities
     * (entities are used to create tables in db)
     */
    entities?: ENTITIES;
    /**
     * taon repositories
     * (repositories are used to access data from db)
     */
    repositories?: REPOSITORIES;
    /**
     * taon providers
     * (context singletons)
     */
    providers?: PROVIDERS;
    /**
     * taon subscribers
     * (subscribers are used to listen to db events)
     */
    subscribers?: SUBSCRIBERS;
    /**
     * taon migrations
     * (migrations are used to update db schema and achieve proper CI/CD)
     */
    migrations?: MIGRATIONS;
    /**
     * taon middlewares
     * middlewares are used to intercept requests
     * and responses in the context
     */
    middlewares?: MIDDLEWARES;
    /**
     * Should context use session:
     * - on backend for fetch
     * - cors with credentials     *
     *
     * @default true
     */
    useSession?: boolean;
    /**
     * taon is not going to write .rest files to cwd()
     */
    skipWritingServerRoutes?: boolean;
    /**
     * TODO - this is still in progress
     * @deprecated
     */
    productionMode?: boolean;
    /**
     * If you want your context to never be started as separated server
     * use abstract: true
     * @default: false
     */
    abstract?: boolean;
    logs?: boolean | ConnectionOptionsLogs;
    database?: boolean | Partial<DatabaseConfig>;
    kv_database?: boolean | Partial<KVDatabaseConfig>;
    /**
     * disable default realtime communication through TCP upgrade sockets
     */
    disabledRealtime?: boolean;
    /**
     * Will be removed soon - cloud will handle certs and https
     * @deprecated
     */
    https?: {
      key: string;
      cert: string;
    };
    /**
     * TODO - will be removed soon
     * @deprecated
     */
    publicAssets?: { serverPath: string; locationOnDisk: string }[];
    /**
     * by default cwd === process.cwd()
     */
    cwd?: string;
  }
  //#endregion

  //#region models / http
  export namespace Http {
    export type ContextENDPOINT = { target: Function; initFN: Function };

    export type FormlyFromType = 'material' | 'bootstrap';

    export type ExpressContext<T> = (
      req: ExpressRequest<any>,
      res: ExpressResponse<any>,
    ) => T;

    export type SyncResponse<T> = string | T;

    export interface TaonStreamResponseOptions {
      stream: ReadableStream<Uint8Array>;

      statusCode?: number;

      contentType?: string;

      /**
       * Causes Content-Disposition: attachment
       */
      filename?: string;

      /**
       * inline | attachment
       * default attachment when filename is provided
       */
      disposition?: 'inline' | 'attachment';

      /**
       * Only when actually known.
       * Streaming ZIP usually won't know this.
       */
      contentLength?: number;

      headers?: Record<string, string>;
    }

    export type ResponseFuncOpt<T> = {
      /**
       * send to user response with circural dependencies
       */
      circResponse?: (anyResponse: any) => SyncResponse<T>;
      /**
       * send stream to user - it does not end conneciton
       */
      streamResponse?: (
        streamOptions: TaonStreamResponseOptions,
      ) => SyncResponse<T>;
    };

    export type SyncResponseFunc<T> = (
      options?: ResponseFuncOpt<T>,
    ) => SyncResponse<T>;
    export type MixResponse<T> = SyncResponse<T> | ExpressContext<T>;

    export type PromiseObservableMix<T> = Promise<T> & {
      observable: Observable<T>;
    };

    export interface ClientAction<T> {
      /**
       * @deprecated use request() mehods instead
       */
      readonly received?: PromiseObservableMix<HttpResponse<T>>;
      request?(
        fetchConfig?: Ng2RestFetchRequestConfig,
      ): PromiseObservableMix<HttpResponse<T>>;
    }

    export interface RequestResults {
      bodyFormDataFiles?: TaonUploadedFile[];

      t: Translation;
      expressPath: string;
    }

    export interface AsyncResponse<T> {
      (
        req?: ExpressRequest<any>,
        res?: ExpressResponse<any>,
        results?: RequestResults,
      ): Promise<SyncResponse<T> | SyncResponseFunc<T>>;
    }

    export type Response<T = string> = AsyncResponse<T> & ClientAction<T>;

    //#region @websql
    export interface AuthCallBack {
      (methodReference: Function): RequestHandler;
    }

    //#endregion
  }
  //#endregion

  //#region models / start params
  export interface TaonInitializeParams {
    /**
     * app is not starting - only something with migrations is done
     */
    onlyMigrationRun?: boolean;
    /**
     * NodeJS migrations revert to times
     * (TODO this is only for localhost - something for Taon Cloud needed)
     */
    onlyMigrationRevertToTimestamp?: number;
    /**
     * Gather all revert migration code (for cloudfalre reverting)
     */
    onlyMigrationRevertAll?: boolean;
    /**
     * for now cloudfalre fetch api needs this to run
     */
    overrideExpressApp?: Application;
    overrideHost?: string;
    overrideContextName?: string;
    cloudflareEnv?: any;
  }

  export interface TaonCtrlBeforeEachRequestParams<CONTROLLER = any> {
    req: ExpressRequest;
    res: ExpressResponse;
    expressPath: string;
    classConfig: Partial<ControllerConfig>;
    methodConfig: Partial<MethodConfig<CONTROLLER>>;
    t: Translation;
  }

  export interface StartParams extends TaonInitializeParams {
    port?: number;
    args?: string[];
  }

  export interface TaonCtxCloneParams {
    useAsRemoteContext?: boolean;
    overrideRemoteHost?: string;
    overrideContextName?: string;
    overrideUseSession?: boolean;
    overrideHost?: string;
    sourceContext?: EndpointContext;
  }

  //#endregion
}

export type TaonPaginationSortDirection = 'asc' | 'desc' | '';

export interface TaonPaginationSort {
  field: string;
  direction: TaonPaginationSortDirection;
}

export interface TaonPaginationQuery<T = string> {
  pageNumber?: number;
  pageSize?: number;

  /**
   * Global search.
   */
  search?: string;

  /**
   * Column-specific filtering.
   */
  filters?: Record<string, unknown>;

  sort?: TaonPaginationSort;

  /**
   * Optional custom query method defined on controller.
   */
  callQueryMethod?: keyof T;
}

//#region multer file uplaod repsonse
export interface MulterFileUploadResponse {
  ok: boolean;
  originalName: string;

  /**
   * R2 object key or local generated filename.
   *
   * Examples:
   * files/2026/08/07/uuid-photo.jpg
   * uuid-photo.jpg
   *
   * name change to this to avoid confusion with originalname
   * (similar to originalname with added uniq part)
   */
  savedAs: string;

  size: number;
  mimetype: string;
}
//#endregion

export type TaonAppState =
  | 'running'
  | 'draining'
  | 'maintenance'
  | 'awaiting-migrations'
  | 'migration'
  | 'raw-migration'
  | 'migration-failed'
  | 'awaiting-rollback'
  | 'rollback'
  | 'rollback-failed'
  | 'deployment-failed';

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
  estimatedResumeAt: number | null;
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
}

export interface TaonD1MigrationDatabase {
  prepare(sql: string): TaonD1PreparedStatement;
  batch(statements: TaonD1PreparedStatement[]): Promise<unknown>;
}
