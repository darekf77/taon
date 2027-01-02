import {
  crossPlatformPath,
  UtilsOs,
  _,
  path,
  dotTaonFolder,
} from 'tnp-core/src';

import type { EndpointContext } from './endpoint-context';
import { Models } from './models';

//#region constants

const databaseForElectronApp = 'databases-for-electron-apps';
const databaseForNormalApp = 'databases-for-electron-apps';

//#endregion

export class DbLocation {
  constructor(private ctx: EndpointContext) {}

  //#region methods & getters / database base location

  private get databaseBaseLocation(): string {
    //#region @backendFunc

    const isElectron = UtilsOs.isRunningInElectron();

    if (this.ctx.isLocalhostDevMode) {
      return crossPlatformPath([
        process.cwd(),
        ...(isElectron
          ? [dotTaonFolder, databaseForElectronApp]
          : [Models.DatabasesFolder]),
      ]);
    }

    return crossPlatformPath([
      UtilsOs.getRealHomeDir(),
      dotTaonFolder,
      isElectron ? databaseForElectronApp : databaseForNormalApp,
      this.ctx.appId || _.snakeCase(process.cwd()).replace(/_/, '.'),
    ]);

    //#endregion
  }

  //#endregion

  //#region methods & getters / sqlite db location

  get sqlLiteDbLocation(): string {
    //#region @backendFunc

    return crossPlatformPath([
      this.databaseBaseLocation,
      'sqlite',
      `${this.ctx.contextName}.sqlite`,
    ]);

    //#endregion
  }

  //#endregion

  //#region methods & getters / kv db json location base

  private get kvDbJsonLocationBase(): string {
    //#region @backendFunc

    return crossPlatformPath([this.databaseBaseLocation, 'kv']);

    //#endregion
  }

  //#endregion

  //#region methods & getters / bucket db location base

  public get bucketFileDbLocationBase(): string {
    //#region @backendFunc

    return crossPlatformPath([this.databaseBaseLocation, 'bucket']);

    //#endregion
  }

  //#endregion

  //#region methods & getters / kv db json folder location

  get kvDbJsonLocationBaseFolderLocation(): string {
    //#region @backendFunc

    return crossPlatformPath(
      path.dirname(this.kvDbJsonLocationForClass('AnyTaonClassName')),
    );

    //#endregion
  }

  //#endregion

  //#region methods & getters / kv db json location for class

  kvDbJsonLocationForClass(className: string): string {
    //#region @backendFunc

    if (_.isFunction(this.ctx.kvDatabaseConfig?.dbLocationFn)) {
      return this.ctx.kvDatabaseConfig.dbLocationFn({
        contextName: this.ctx.contextName,
        baseLocation: this.kvDbJsonLocationBase,
        ctx: this.ctx,
        cwd: this.ctx.cwd,
        port: this.ctx.uriPort,
        repositoryClassName: className,
      });
    }

    return crossPlatformPath([
      this.kvDbJsonLocationBase,
      `kv-${this.ctx.contextName}__${className}.json`,
    ]);

    //#endregion
  }

  //#endregion
}
