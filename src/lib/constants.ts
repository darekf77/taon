export const TAON_MIGRATION_META_TABLE_NAME = 'TAON_MIGRATION_META';
export const TAON_APP_STATE_META_TABLE_NAME = 'TAON_APP_STATE_META';

export const onlyMigrationRevertToTimestampString =
  'onlyMigrationRevertToTimestamp';

export const DISPLAY_MIGRATION_SQL_CODE_TYPE_STRING =
  'DISPLAY_MIGRATION_SQL_CODE_TYPE';

export const TAON_LOCAL_DEV_STRING = 'TAON_LOCAL_DEV';

export const TAON_TEMP_STORAGE_STRING = 'TAON_TEMP_STORAGE';

export const TAON_DEPLOYMENT_ID_STRING = 'TAON_DEPLOYMENT_ID';

export const DISPLAY_RAW_SQL_COMMANDS_STRING = 'DISPLAY_RAW_SQL_COMMANDS';

export const onlyMigrationRunString = 'onlyMigrationRun';
export const onlyMigrationRevertAllFlagString = 'onlyMigrationRevertAllFlag';

export const TaonCloudflareDeploymentTableName = 'TaonCloudflareDeployment';

export const localFileLangHeader = 'taon-t-lang';

export type TaonEntityKeysToOmit =
  | 'ctrl'
  | 'clone'
  | '__endpoint_context__'
  | 'getOriginalConstructor'
  | 'getOriginalPrototype'
  | 'ctx'
  | 'inject'
  | '_'
  | 'relation'
  | 'relations'
  | 'inject'
  | 'injectRepo';

export const TaonEntityKeysToOmitArr: TaonEntityKeysToOmit[] = [
  'ctrl',
  'clone',
  '__endpoint_context__',
  'getOriginalConstructor',
  'getOriginalPrototype',
  'ctx',
  'inject',
  '_',
  'relation',
  'relations',
  'inject',
  'injectRepo',
];

import { InjectionToken } from '@angular/core';

import type { TaonContext } from './create-context';
import { TaonTranslationsMapImport } from '@taon-dev/i18n/src';

let TAON_CONTEXT: InjectionToken<TaonContext>;
//#region @browser
TAON_CONTEXT = new InjectionToken<TaonContext>('TAON_CONTEXT');
//#endregion

let CURRENT_HOST_BACKEND_PORT: InjectionToken<number>;
//#region @browser
CURRENT_HOST_BACKEND_PORT = new InjectionToken<number>(
  'CURRENT_HOST_BACKEND_PORT',
);
//#endregion

let CURRENT_HOST_URL: InjectionToken<string>;
//#region @browser
CURRENT_HOST_URL = new InjectionToken<string>('CURRENT_HOST_URL');
//#endregion

export { TAON_CONTEXT, CURRENT_HOST_BACKEND_PORT, CURRENT_HOST_URL };

export const TaonBaseRepositoryClassName = 'TaonBaseRepository';

export const TaonBaseStorageRepositoryClassName = 'TaonBaseStorageRepository';

export const apiPrefix = 'api';

export const Replecables = {
  /**
   * In runtime this becomes relative path to current file
   */
  __FILE_RELATIVE_PATH__: '',
  /**
   * In runtime this becomes taon translation impors for specyfic file
   */
  __LANG_IMPORT_MAP__: {} as TaonTranslationsMapImport,
};
