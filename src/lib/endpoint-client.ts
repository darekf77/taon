//#region imports
import { Translation } from '@taon-dev/i18n/src';
import { JSON10 } from 'json10/src';
import {
  decodeMappingForHeaderJson,
  Ng2RestFetchRequestConfig,
  Resource,
  RestHeaders,
  ResponseTypeFetchHeaderKey,
} from 'ng2-rest/src';
import { from } from 'rxjs';
import { config, Helpers, UtilsHttp } from 'tnp-core/src';
import { CoreModels } from 'tnp-core/src';
import { UtilsOs } from 'tnp-core/src';
import { _ } from 'tnp-core/src';

import type { TaonBaseMiddleware } from './base-classes/base-middleware';
import { MethodConfig } from './config/method-config';
import { ParamConfig } from './config/param-config';
import { localFileLangHeader } from './constants';
import type { EndpointContext } from './endpoint-context';
import { createFetchExpressAdapter } from './express-fetch-adapter';
import { ClassHelpers } from './helpers/class-helpers';
import { Models } from './models';
import { Symbols } from './symbols';
import {
  ensureLocalHttpControl,
  registerLocalHttpBackend,
} from './local-http-bridge';
import { localHttpPublicBase, toLocalApiUrl } from './local-http-url';
import { PageLocalCookieJar } from './local-http-cookies';
//#endregion

export class EndpointClient {
  private pageCookieJar: PageLocalCookieJar | undefined;

  constructor(private ctx: EndpointContext) {}

  async dispose(): Promise<void> {
    if (this.pageCookieJar) await this.pageCookieJar.dispose();
    this.pageCookieJar = undefined;
  }

  //#region methods & getters / init client
  /**
   * client can be browser or nodejs (when remote host)
   */
  public initClient(
    target: Function,
    httpRequestType: CoreModels.HttpMethod,
    methodConfig: Partial<MethodConfig>, // Models.Http.Rest.MethodConfig,
    expressPath: string,
  ): void {
    const ctx = this.ctx;
    // const controllerInstance = this.getInstanceBy(
    //   target as any,
    // ) as TaonBaseController;

    // console.log({ clientExpressPath: expressPath });
    // console.log(
    //   `CLIENT: expressPath: "${expressPath}" interceptor for method: ${methodConfig.calculatedMiddlewares?.length} `,
    // );

    //#region init middlewares
    const middlewares = methodConfig.calculatedMiddlewares;
    const middlewaresInstances = middlewares
      .map(f => ctx.getInstanceBy(f as any) as TaonBaseMiddleware)
      .filter(f => _.isFunction(f.interceptClientMethod));

    middlewaresInstances.forEach(instance => {
      const middlewareName = ClassHelpers.getName(instance);
      // middlewareName - only needed for inheritace and uniqness of interceptors
      const interceptorKey = `${middlewareName}-${methodConfig.type?.toUpperCase()}-${expressPath}`;
      Resource.methodsInterceptors.set(interceptorKey, {
        intercept: ({ req, next }) => {
          return instance.interceptClientMethod(
            {
              req,
              next,
            },
            {
              methodName: methodConfig.methodName as any,
              expressPath,
              httpRequestType: httpRequestType,
            },
          );
        },
      });
    });
    //#endregion

    //#region handle electron ipc request

    if (UtilsOs.isElectron) {
      const electronApi = (
        window as Window & {
          electron?: {
            taonRequest?: (payload: {
              contextName: string;
              origin: string;
              url: string;
              method: string;
              credentials: RequestCredentials;
              headers: [string, string][];
              body: ArrayBuffer | null;
            }) => Promise<
              | {
                  status: number;
                  statusText: string;
                  headers: [string, string][];
                  body: ArrayBuffer | null;
                }
              | Error
            >;
          };
        }
      ).electron;
      const dispatch = async (request: Request): Promise<Response> => {
        if (typeof electronApi?.taonRequest !== 'function') {
          throw new Error(
            '[taon HTTP] Dedicated Electron preload taonRequest API is unavailable.',
          );
        }
        const arrayBuffer = UtilsHttp.HttpMethodsWithoutBodySupport.includes(
          request.method?.toLowerCase() as UtilsHttp.Method,
        )
          ? null
          : await request.arrayBuffer();
        const payload = {
          contextName: ctx.contextName,
          origin: ctx.uriOrigin,
          url: request.url,
          method: request.method,
          credentials: request.credentials,
          headers: (() => {
            const result: [string, string][] = [];
            request.headers.forEach((value, name) => {
              result.push([name, value]);
            });
            return result;
          })(),
          body: arrayBuffer && arrayBuffer.byteLength ? arrayBuffer : null,
        };

        const responsePayload = await electronApi.taonRequest(payload);

        if (responsePayload instanceof Error) {
          throw responsePayload;
        }

        return new Response(responsePayload.body ?? null, {
          status: responsePayload.status,
          statusText: responsePayload.statusText,
          headers: responsePayload.headers,
        });
      };
      const useLocalHttp = !ctx.isRemoteHost && ctx.config.localHttp !== false;
      const publicBase = useLocalHttp ? localHttpPublicBase(ctx) : undefined;
      if (useLocalHttp) {
        registerLocalHttpBackend({
          publicBase,
          context: ctx.contextNameForCommunication,
          backendBase: ctx.host,
          dispatch,
          ready: () => ctx.localHttpReady,
        });
      }
      Resource.registerTransport(
        'ipc-electron',
        async (url, init) => {
          if (!useLocalHttp || !ctx.localHttpReady)
            return dispatch(new Request(url, init));
          await ensureLocalHttpControl(publicBase);
          const requestUrl = new URL(url);
          return fetch(
            toLocalApiUrl(
              publicBase,
              ctx.contextNameForCommunication,
              ctx.host,
              requestUrl.pathname + requestUrl.search,
            ),
            init,
          );
        },
        ctx.uriOrigin,
      );
    }
    //#endregion

    if (UtilsOs.isWebSQL) {
      // Helpers.info('registering websql express adapter')
      this.pageCookieJar ??= new PageLocalCookieJar(
        `taon:${ctx.appId || new URL(document.baseURI).pathname}:${ctx.contextName}`,
        location.protocol === 'https:' ||
          ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
      );
      const handler = this.pageCookieJar.wrap(
        createFetchExpressAdapter(
          ctx.expressApp,
          this.pageCookieJar.adapterOptions,
        ),
      );
      const useLocalHttp = !ctx.isRemoteHost && ctx.config.localHttp !== false;
      const publicBase = useLocalHttp ? localHttpPublicBase(ctx) : undefined;
      if (useLocalHttp) {
        registerLocalHttpBackend({
          publicBase,
          context: ctx.contextNameForCommunication,
          backendBase: ctx.host,
          dispatch: handler,
          ready: () => ctx.localHttpReady,
        });
      }
      Resource.registerTransport(
        'js-mock',
        async (url, init) => {
          if (!useLocalHttp || !ctx.localHttpReady)
            return handler(new Request(url, init));
          await ensureLocalHttpControl(publicBase);
          const requestUrl = new URL(url);
          return fetch(
            toLocalApiUrl(
              publicBase,
              ctx.contextNameForCommunication,
              ctx.host,
              requestUrl.pathname + requestUrl.search,
            ),
            init,
          );
        },
        ctx.uriOrigin,
      );
    }

    return this.normalHttpRequest(
      target,
      methodConfig,
      httpRequestType,
      expressPath,
    );
  }
  //#endregion

  //#region normal http request
  private normalHttpRequest(
    target: Function,
    methodConfig: Partial<MethodConfig>,
    httpRequestType: CoreModels.HttpMethod,
    expressPath: string,
  ): void {
    //#region handle normal request

    // TODO QUICK_FIX may not be good idea
    const storage = globalThis;

    const ctx = this.ctx;

    target.prototype[methodConfig.methodName as any] = function (
      this: { t: Translation },
      ...args
    ): Models.Http.ClientAction<any> {
      // console.log('this t', { t: this.t });
      // console.log('[init method browser] FRONTEND expressPath', expressPa/h)
      // const productionMode = FrameworkContext.isProductionMode;

      //#region resolve frontend parameters

      //#region set initial header && assign rest

      let rest: ReturnType<typeof Resource.create>;
      const requestHeaders = RestHeaders.from({});
      const strategy = ctx.isRemoteHost
        ? 'http'
        : UtilsOs.isWebSQL
          ? 'js-mock'
          : UtilsOs.isElectron
            ? 'ipc-electron'
            : 'http';

      if (this.t) {
        requestHeaders.set(localFileLangHeader, this.t.localFileLang);
      }

      // if (!endpoints[ctx.uriOrigin][expressPath]) {
      if (
        methodConfig.overrideContentType &&
        !methodConfig.overrideResponseType
      ) {
        //#region assign only override content type
        rest = Resource.create(ctx.uriOrigin, expressPath, {
          strategy,
          responseMapping: {
            entity: Symbols.old.MAPPING_CONFIG_HEADER,
            circular: Symbols.old.CIRCURAL_OBJECTS_MAP_BODY_PARAM,
          },
        });
        requestHeaders.apply({
          'Content-Type': methodConfig.overrideContentType,
          Accept: methodConfig.overrideContentType,
        });
        //#endregion
      } else if (
        methodConfig.overrideContentType &&
        methodConfig.overrideResponseType
      ) {
        //#region assign both
        rest = Resource.create(ctx.uriOrigin, expressPath, {
          strategy,
          responseMapping: {
            entity: Symbols.old.MAPPING_CONFIG_HEADER,
            circular: Symbols.old.CIRCURAL_OBJECTS_MAP_BODY_PARAM,
          },
        });
        requestHeaders.apply({
          'Content-Type': methodConfig.overrideContentType,
          Accept: methodConfig.overrideContentType,
          [ResponseTypeFetchHeaderKey]: methodConfig.overrideResponseType,
        });
        //#endregion
      } else if (
        !methodConfig.overrideContentType &&
        methodConfig.overrideResponseType
      ) {
        //#region assign response type only
        rest = Resource.create(ctx.uriOrigin, expressPath, {
          strategy,
          responseMapping: {
            entity: Symbols.old.MAPPING_CONFIG_HEADER,
            circular: Symbols.old.CIRCURAL_OBJECTS_MAP_BODY_PARAM,
          },
        });
        requestHeaders.apply({
          [ResponseTypeFetchHeaderKey]: methodConfig.overrideResponseType,
        });
        //#endregion
      } else {
        //#region skip initial headers
        rest = Resource.create(
          ctx.uriOrigin,
          expressPath,
          {
            strategy,
            responseMapping: {
              entity: Symbols.old.MAPPING_CONFIG_HEADER,
              circular: Symbols.old.CIRCURAL_OBJECTS_MAP_BODY_PARAM,
            },
          },
          // Symbols.old.MAPPING_CONFIG_HEADER as any,
          // Symbols.old.CIRCURAL_OBJECTS_MAP_BODY as any,
        );
        //#endregion
      }
      if (methodConfig.overrideContentType) {
        requestHeaders.set('Content-Type', methodConfig.overrideContentType);
        requestHeaders.set('Accept', methodConfig.overrideContentType);
      }

      //#endregion

      const method = httpRequestType.toLowerCase();

      const pathPrams = {};
      let queryParams = {};
      let bodyObjectOnFE = {};

      args.forEach((param, i) => {
        let currentParam: Partial<ParamConfig> = void 0 as any;

        for (let pp in methodConfig.parameters) {
          let v = methodConfig.parameters[pp];
          if (v.index === i) {
            currentParam = v;
            break;
          }
        }

        if (!currentParam) {
          const errorMessage =
            `[${config.frameworkName}] Unable to resolve parameter` +
            ` at index ${i} for method ${methodConfig.methodName as any}
            at path ${expressPath}.


            Did you forget @GET('param'), @POST etc. for you parmas?

            `;

          throw new Error(errorMessage);
        }

        const optionsDecodeHeader = {
          useFirstArrayItemClassNameForAllElements: true,
        };

        if (currentParam.paramType === 'Path') {
          //#region handle path params
          pathPrams[currentParam.paramName] = param;
          //#endregion
        }
        if (currentParam.paramType === 'Query') {
          //#region handle query params
          if (currentParam.paramName) {
            const mapping = decodeMappingForHeaderJson(
              param,
              optionsDecodeHeader,
            );
            if (mapping) {
              requestHeaders.set(
                `${Symbols.old.MAPPING_CONFIG_HEADER_QUERY_PARAMS}${currentParam.paramName.toLowerCase()}`,
                JSON.stringify(mapping),
              );
            }
            queryParams[currentParam.paramName] = param;
          } else {
            const mapping = decodeMappingForHeaderJson(
              param,
              optionsDecodeHeader,
            );
            if (mapping) {
              requestHeaders.set(
                Symbols.old.MAPPING_CONFIG_HEADER_QUERY_PARAMS,
                JSON.stringify(mapping),
              );
            }
            queryParams = _.cloneDeep(param);

            if (currentParam.sendCircuralObject) {
              //#region process circural object form fe
              let circuralFromItem = [];
              queryParams = JSON10.parse(
                JSON10.stringify(queryParams, void 0, void 0, circs => {
                  circuralFromItem = circs;
                }),
              );
              requestHeaders.set(
                Symbols.old.CIRCURAL_OBJECTS_MAP_QUERY_PARAM,
                JSON10.stringify(circuralFromItem),
              );
              //#endregion
            }
          }
          //#endregion
        }
        if (currentParam.paramType === 'Header') {
          //#region handler header params
          if (currentParam.paramName) {
            if (currentParam.paramName === Symbols.old.MDC_KEY) {
              // parese MDC
              requestHeaders.set(
                currentParam.paramName,
                encodeURIComponent(JSON.stringify(param)),
              );
            } else {
              requestHeaders.set(currentParam.paramName, param);
            }
          } else {
            for (let header in param) {
              requestHeaders.set(header, param[header]);
            }
          }
          //#endregion
        }
        if (currentParam.paramType === 'Cookie') {
          //#region handle cookie params
          Resource.Cookies.write(
            currentParam.paramName,
            param,
            currentParam.expireInSeconds,
          );
          //#endregion
        }
        if (currentParam.paramType === 'Body') {
          //#region handle body params
          const isFormDataOrBinary =
            param instanceof Blob ||
            param instanceof ArrayBuffer ||
            ArrayBuffer.isView(param) ||
            (!_.isBoolean(param) &&
              !_.isNumber(param) &&
              ClassHelpers.getName(param) === 'FormData');

          // console.log({ param, isFormDataOrBinary });

          if (currentParam.paramName) {
            //#region handle in param
            if (isFormDataOrBinary) {
              //#region prevent posting/putting not full body as FormData
              throw new Error(`[taon - framework] Don use param names when posting / putting FormData.
              Use this:
// ...
(@Taon.Http.Param.Body() formData: FormData) ...
// ...

instead
  // ...
  (@Taon.Http.Param.Body('${currentParam.paramName}') formData: FormData) ...
// ...
`);
              //#endregion
            }
            const mapping = decodeMappingForHeaderJson(
              param,
              optionsDecodeHeader,
            );
            if (mapping) {
              requestHeaders.set(
                `${Symbols.old.MAPPING_CONFIG_HEADER_BODY_PARAMS}${currentParam.paramName.toLowerCase()}`,
                JSON.stringify(mapping),
              );
            }
            bodyObjectOnFE[currentParam.paramName] = param;
            //#endregion
          } else {
            //#region handle whoel body
            if (!isFormDataOrBinary) {
              const mapping = decodeMappingForHeaderJson(
                param,
                optionsDecodeHeader,
              );
              if (mapping) {
                requestHeaders.set(
                  Symbols.old.MAPPING_CONFIG_HEADER_BODY_PARAMS,
                  JSON.stringify(mapping),
                );
              }
            }

            bodyObjectOnFE = param;

            if (currentParam.sendCircuralObject && !isFormDataOrBinary) {
              //#region process circural object form fe
              let circuralFromItem = [];
              bodyObjectOnFE = JSON10.parse(
                JSON10.stringify(bodyObjectOnFE, void 0, void 0, circs => {
                  circuralFromItem = circs;
                }),
              );
              requestHeaders.set(
                Symbols.old.CIRCURAL_OBJECTS_MAP_BODY_PARAM,
                JSON10.stringify(circuralFromItem),
              );
              //#endregion
            }
            //#endregion
          }
          //#endregion
        }
      });

      //#endregion

      const httpResultObj: Models.Http.ClientAction<any> = {
        /**
         * @deprecated use request()
         */
        get received() {
          return rest
            .model(pathPrams, { headers: requestHeaders })
            [method](bodyObjectOnFE, [queryParams]);
        },
        request(fetchConfig?: Ng2RestFetchRequestConfig) {
          //#region again make sure that mixed headers will get override content values
          if (
            fetchConfig?.headers ||
            methodConfig.overrideContentType === 'application/octet-stream'
          ) {
            const headers = new Headers(fetchConfig?.headers);
            for (const [key, value] of Object.entries(
              requestHeaders.toJSON(),
            )) {
              if (!headers.has(key)) {
                headers.set(
                  key,
                  Array.isArray(value) ? value.join(',') : value,
                );
              }
            }
            if (
              methodConfig.overrideContentType === 'application/octet-stream'
            ) {
              headers.set('Content-Type', 'application/octet-stream');
            }
            fetchConfig = { ...fetchConfig, headers };
          }
          //#endregion

          return rest
            .model(pathPrams, { headers: requestHeaders })
            [method](bodyObjectOnFE, [queryParams], fetchConfig);
        },
      };
      return httpResultObj as Models.Http.ClientAction<any>;
    };
    //#endregion
  }
  //#endregion
}
