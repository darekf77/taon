//#region imports
import { CoreModels, Helpers, UtilsOs, _ } from 'tnp-core/src';

import { EndpointContext } from './endpoint-context';
import { ContextsEndpointStorage } from './endpoint-context-storage';
import { Models } from './models';
import { TaonAdmin } from './ui/taon-admin-mode-configuration/taon-admin.service'; // @browser
import { UtilsSQLdbGraph } from './utils-sql-db-graph';
//#endregion

/**
 * @returns function that returns context function.
 * Context function can be used to dynamically
 * create context with specific configuration.
 */
export const createContextTemplate = <
  //#region context generic args
  CTX extends Record<string, object>,
  CTRL extends Record<string, new (...args: any[]) => any>,
  ENTITY extends Record<string, new (...args: any[]) => any>,
  REPO extends Record<string, new (...args: any[]) => any>,
  PROVIDER extends Record<string, new (...args: any[]) => any>,
  SUBSCRIBER extends Record<string, new (...args: any[]) => any>,
  MIGRATION extends Record<string, new (...args: any[]) => any>,
  MIDDLEWARE extends Record<string, new (...args: any[]) => any>,
  //#endregion
>(
  configFn: (
    env: any,
  ) => Models.ContextOptions<
    CTX,
    CTRL,
    ENTITY,
    REPO,
    PROVIDER,
    SUBSCRIBER,
    MIGRATION,
    MIDDLEWARE
  >,
) => {
  return () => {
    return createContext<
      CTX,
      CTRL,
      ENTITY,
      REPO,
      PROVIDER,
      SUBSCRIBER,
      MIGRATION,
      MIDDLEWARE
    >(configFn);
  };
};

/**
 * REQURIED PROPERTY:
 * - contextName
 */
const createContextFn = <
  //#region context generic args
  CTX extends Record<string, object>,
  CTRL extends Record<string, new (...args: any[]) => any>,
  ENTITY extends Record<string, new (...args: any[]) => any>,
  REPO extends Record<string, new (...args: any[]) => any>,
  PROVIDER extends Record<string, new (...args: any[]) => any>,
  SUBSCRIBER extends Record<string, new (...args: any[]) => any>,
  MIGRATION extends Record<string, new (...args: any[]) => any>,
  MIDDLEWARES extends Record<string, new (...args: any[]) => any>,
  //#endregion
>(
  configFn: (
    env: any,
  ) => Models.ContextOptions<
    CTX,
    CTRL,
    ENTITY,
    REPO,
    PROVIDER,
    SUBSCRIBER,
    MIGRATION,
    MIDDLEWARES
  >,
  cloneOptions: Models.TaonCtxCloneParams,
) => {
  cloneOptions = cloneOptions || {};
  let config = configFn({});
  // console.log(
  //   `

  //   [Taon] Creating context ${config.contextName}...`,
  //   {config},
  // );
  const endpointContextRef = new EndpointContext(
    config,
    configFn,
    cloneOptions,
  );

  const res = {
    //#region contexts
    get contextName() {
      return config.contextName;
    },
    //#endregion

    get expressApp() {
      return endpointContextRef.expressApp;
    },

    get appId() {
      return config.appId;
    },

    /**
     * Clone context as remove and  make it nob-abstract
     */
    cloneAsRemote: (
      cloneOpt?: Pick<
        Models.TaonCtxCloneParams,
        'overrideRemoteHost' | 'overrideContextName' | 'overrideUseSession'
      >,
    ) => {
      // if (endpointContextRef.config.abstract) {
      //   throw `[taon][cloneAsRemote] You can clone abstract context as remote context.
      //   Use context composition instead:
      //   const New${endpointContextRef.config.contextName} = Taon.createContext(()=>({
      //     contexts: { endpointContextRef.config.contextName },
      //     ...
      //   }));

      //   `;
      // }

      cloneOpt = cloneOpt || {};

      const opt: Models.TaonCtxCloneParams = {
        ...cloneOpt,
        sourceContext: endpointContextRef,
        useAsRemoteContext: true,
      };
      return createContextFn(configFn, opt);
    },

    /**
     * Clone context as normal and  make it nob-abstract
     */
    cloneAsNormal: (
      cloneOpt?: Partial<
        Pick<
          Models.TaonCtxCloneParams,
          'overrideHost' | 'overrideContextName' | 'overrideUseSession'
        >
      >,
    ) => {
      // if (endpointContextRef.config.abstract) {
      //   throw `[taon][cloneAsRemote] You can clone abstract context as remote context.
      //   Use context composition instead:
      //   const New${endpointContextRef.config.contextName} = Taon.createContext(()=>({
      //     contexts: { endpointContextRef.config.contextName },
      //     ...
      //   }));

      //   `;
      // }

      cloneOpt = cloneOpt || {};
      const opt: Models.TaonCtxCloneParams = {
        ...cloneOpt,
        sourceContext: endpointContextRef,
        useAsRemoteContext: false,
      };
      return createContextFn(configFn, opt);
    },

    //#region context
    /**
     * @deprecated
     * - get reference to internal context
     */
    async __ref() {
      if (!endpointContextRef.inited) {
        await endpointContextRef.endpointCore.init({
          initFromRecrusiveContextResovle: true,
        });
      }
      return endpointContextRef;
    },
    /**
     * only for internal use
     * @deprecated
     */
    get __refSync() {
      return endpointContextRef;
    },
    getClassInstance<T>(ctor: new (...args: any[]) => T): T {
      return endpointContextRef.getInstanceBy(ctor);
    },

    getClass<T>(ctor: new (...args: any[]) => T): new (...args: any[]) => T {
      const classFun = endpointContextRef.getClassFunByClass(ctor);
      return classFun as any;
      //#region old
      // TODO hmmmm for now context for controller inside api service
      // const allContexts = Object.values(classFun[Symbols.orignalClassClonesObj] || {}).map(classFn => {
      //   return {
      //     ctx: classFn[Symbols.ctxInClassOrClassObj] as EndpointContext,
      //     classFn,
      //   }
      // })
      // const activeContext = allContexts.find(c => c.ctx.inited);
      // debugger
      // console.log('activeContext', activeContext.ctx.contextName);
      // return activeContext.ctx.getClassFunByClass(ctor) as any;
      //#endregion
    },
    //#endregion
    //#region initialize
    /**
     * - create controller instances for context
     * - init database (if enable) + migation scripts
     */
    initialize: async (
      overrideOptions?: Models.TaonInitializeParams,
    ): Promise<EndpointContext> => {
      if (!overrideOptions && UtilsOs.isRunningInCloudflareWorker()) {
        // const { Taon } = await import('./index');
        throw new Error(`[taon-framework][ctx=${config?.contextName}] You are required to
        pass start start params into <context>.initialize()
        function when in cloudflare worker.

        `);
      }

      overrideOptions = overrideOptions || {};
      {
        //#region init in set timeout

        ContextsEndpointStorage.Instance.set(endpointContextRef);
        // setTimeout(async () => {
        // console.log({ overrideOptions });

        //#region initialization of taon
        if (UtilsOs.isRunningInDocker()) {
          const activeContext = config?.activeContext || null;
          if (
            _.isString(activeContext) &&
            activeContext !== '' &&
            activeContext !== config?.contextName
          ) {
            console.warn(
              `[taon] Context ${endpointContextRef.contextName} is not active context, skipping initialization.`,
            );
            return endpointContextRef;
          }
        }

        endpointContextRef.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'reg' + 'ion'} ${endpointContextRef.contextName}`,
          );

        await endpointContextRef.endpointCore.init(overrideOptions);

        if (endpointContextRef.abstract) {
          throw new Error(`Abstract context can not be initialized`);
        }

        await endpointContextRef.initEntities();

        await endpointContextRef.initSubscribers();

        await endpointContextRef.initDatabaseConnection();

        //#region draw sql graphs
        if (
          endpointContextRef.connection &&
          !UtilsOs.isRunningInCloudflareWorker() &&
          !UtilsOs.isRunningInCliMode() &&
          !UtilsOs.isRunningInElectron()
        ) {
          const task = Helpers.actionStarted(`Creating sql db graph`);
          // await UtilsSQLdbGraph.createPng(
          //   endpointContextRef.connection,
          //   `${endpointContextRef.sqlLiteDbLocation}.png`,
          // );
          await UtilsSQLdbGraph.createDrawio(
            endpointContextRef.connection,
            `${endpointContextRef.dbLocation.sqlLiteDbLocation}.drawio`,
          );

          await UtilsSQLdbGraph.createText(endpointContextRef.connection, {
            showRelationNames: true,
            absPathToTextFile: `${endpointContextRef.dbLocation.sqlLiteDbLocation}.schema.txt`,
          });
          await UtilsSQLdbGraph.createText(endpointContextRef.connection, {
            showRelationNames: false,
            showColumns: false,
            showColumnTypes: false,
            absPathToTextFile: `${endpointContextRef.dbLocation.sqlLiteDbLocation}.overview.txt`,
          });
          task.done();
        }
        //#endregion

        // console.log('DB INITED!!!!!!!!!!!!!!!!!')
        if (!endpointContextRef.isProductionCloudflare) {
          await endpointContextRef.dbMigrations.ensureMigrationTableExists();
          await endpointContextRef.dbAppState.ensureAppStateTableExists();
        }

        // console.log(
        //   'connection subscribers',
        //   endpointContextRef?.connection?.subscribers,
        // );
        endpointContextRef.initControllers({
          overrideExpressApp: overrideOptions.overrideExpressApp,
        });

        await endpointContextRef.endpointServer.startServer();

        //#region @websqlb
        endpointContextRef.writeActiveRoutes();

        //#endregion

        await endpointContextRef.initRepositories();

        await endpointContextRef.initClassesLowDashInitFunction();

        if (endpointContextRef.databaseConfig) {
          //#region handle websql reload data
          //#region @browser
          let keepWebsqlDbDataAfterReload = false;

          keepWebsqlDbDataAfterReload =
            TaonAdmin.Instance?.keepWebsqlDbDataAfterReload();

          // console.log({ keepWebsqlDbDataAfterReload });

          if (keepWebsqlDbDataAfterReload) {
            !UtilsOs.isRunningInCliMode() &&
              Helpers.info(
                `[taon] Keeping websql data after reload ` +
                  `(context=${endpointContextRef.contextName}).`,
              );
          } else {
            Helpers.info(
              `[taon] Dropping all tables and data ` +
                `(context=${endpointContextRef.contextName}).`,
            );
          }
          //#endregion
          //#endregion

          //#region TODO this may be usefull but for now
          // 2 separate contexts are fine
          // const shouldStartRemoteHost = endpointContextRef.mode !== 'remote-backend(tcp+udp)';
          // if(shouldStartRemoteHost) {
          //   const endpointContextRemoteHostRef = new EndpointContext(config, configFn);
          //   await endpointContextRemoteHostRef.init({
          //     overrideRemoteHost: endpointContextRef.host,
          //     overrideHost: null,
          //   });
          //   endpointContextRemoteHostRef.initMetadata();

          //   endpointContextRef.__contextForControllerInstanceAccess = endpointContextRemoteHostRef;
          // }
          //#endregion

          /**
           * production cloudfalre uses taon admin to preform migrations
           */
          if (endpointContextRef.isProductionCloudflare) {
            // nothing to do - everyhting done with wrangler inside worker
          } else {
            //#region run migrations tasks
            if (
              endpointContextRef.onlyMigrationRevertToTimestamp ||
              endpointContextRef.onlyMigrationRevertAll
            ) {
              //#region revert to simestamp or all

              endpointContextRef.logMigrations &&
                Helpers.log(
                  `[taon] Reverting migrations ${
                    !endpointContextRef.onlyMigrationRevertToTimestamp &&
                    endpointContextRef.onlyMigrationRevertAll
                      ? '(reverting all)'
                      : `(to timestamp ${endpointContextRef.onlyMigrationRevertToTimestamp})`
                  } (context=${endpointContextRef.contextName}).`,
                );
              await endpointContextRef.dbMigrations.revertMigrations({
                timestamp: endpointContextRef.onlyMigrationRevertToTimestamp,
                all:
                  !endpointContextRef.onlyMigrationRevertToTimestamp &&
                  endpointContextRef.onlyMigrationRevertAll,
              });
              //#endregion
            } else {
              //#region apply not completed or all
              endpointContextRef.logMigrations &&
                Helpers.log(
                  `[taon] Running migrations (context=${endpointContextRef.contextName}).`,
                );
              await endpointContextRef.dbMigrations.runAllNotCompletedMigrations();
              //#endregion
            }
            //#endregion
          }
        }

        endpointContextRef.isOnlyGatheringSQLFromMigraitons &&
          console.log(
            `${CoreModels.queryExtract} -- #${'end' + 'reg' + 'ion'} ${endpointContextRef.contextName}`,
          );

        if (
          (UtilsOs.isWebSQL || UtilsOs.isElectron) &&
          typeof window !== 'undefined' &&
          !endpointContextRef.isRemoteHost &&
          endpointContextRef.config.localHttp !== false
        ) {
          const { ensureLocalHttpControl } =
            await import('./local-http-bridge');
          const { localHttpPublicBase } = await import('./local-http-url');
          await ensureLocalHttpControl(localHttpPublicBase(endpointContextRef));
          endpointContextRef.localHttpReady = true;
        }
        return endpointContextRef;
        //#endregion
        // });
        //#endregion
      }
    },
    /**
     * realtime communication with server
     * TCP(upgrade) socket.io (or ipc) based.
     */
    get realtime() {
      return {
        get client() {
          if (!endpointContextRef) {
            throw new Error(
              `Please .initialize() context before using <context>.realtime.client.<anything> `,
            );
          }
          return endpointContextRef.realtimeClient;
        },
        get server() {
          if (!endpointContextRef) {
            throw new Error(
              `Please .initialize() context  before using <context>.realtime.server.<anything> `,
            );
          }
          return endpointContextRef.realtimeServer;
        },
      };
    },
  };
  return res;
};
//#endregion

export const createContext = <
  //#region context generic args
  CTX extends Record<string, object>,
  CTRL extends Record<string, new (...args: any[]) => any>,
  ENTITY extends Record<string, new (...args: any[]) => any>,
  REPO extends Record<string, new (...args: any[]) => any>,
  PROVIDER extends Record<string, new (...args: any[]) => any>,
  SUBSCRIBER extends Record<string, new (...args: any[]) => any>,
  MIGRATION extends Record<string, new (...args: any[]) => any>,
  MIDDLEWARES extends Record<string, new (...args: any[]) => any>,
  //#endregion
>(
  configFn: (
    env: any,
  ) => Models.ContextOptions<
    CTX,
    CTRL,
    ENTITY,
    REPO,
    PROVIDER,
    SUBSCRIBER,
    MIGRATION,
    MIDDLEWARES
  >,
) => {
  return createContextFn(configFn, { useAsRemoteContext: false });
};

export type TaonContext = ReturnType<typeof createContext>;

// const AA = createContext(() => ({ contextName: 'aa' }));
// const BB = AA.cloneAsRemoteContext();
