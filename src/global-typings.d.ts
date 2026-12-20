export {};

declare global {
  var ENV_ANGULAR_NODE_APP: AsyncEnv<typeof import('../env').default>;
  var ENV_ELECTRON_APP: AsyncEnv<typeof import('../env').default>;
  var ENV_MOBILE_APP: AsyncEnv<typeof import('../env').default>;
  var ENV_NPM_LIB_AND_CLI_TOOL: AsyncEnv<typeof import('../env').default>;
  var ENV_VSCODE_PLUGIN: AsyncEnv<typeof import('../env').default>;
}

type AsyncEnv<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => Promise<Awaited<R>>
  : T extends readonly unknown[]
    ? Promise<T>
    : T extends object
      ? { [K in keyof T]: AsyncEnv<T[K]> }
      : Promise<T>;