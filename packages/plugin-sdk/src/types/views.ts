import type { FC } from 'react';

import type { NuclearPluginAPI } from '../api';

export type CustomViewRoute = {
  path: string;
  component?: CustomViewComponent;
  export?: string;
};

export type CustomViewSandbox = {
  /** transpiled CommonJS module source executed inside the sandboxed iframe */
  code: string;
};

export type CustomViewDefinition = {
  id: string;
  title: string;
  icon: string;
  routes: CustomViewRoute[];
  sandbox?: CustomViewSandbox;
};

export type CustomViewProps = {
  params: Record<string, string>;
  api: NuclearPluginAPI;
};

export type CustomViewComponent = FC<CustomViewProps>;

export type ViewsHost = {
  register(view: CustomViewDefinition): void;
  unregister(id: string): void;
};
