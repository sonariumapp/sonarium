import type { NuclearPluginAPI } from '@nuclearplayer/plugin-sdk';

import {
  executeViewSandboxCall,
  parseViewFrameMessage,
  VIEW_SANDBOX_CHANNEL,
  type ViewHostMessage,
} from './viewSandboxProtocol';

export const isViewSandboxMessageEvent = (
  event: MessageEvent,
  frameWindow: Window | null | undefined,
): boolean =>
  frameWindow != null &&
  event.source === frameWindow &&
  event.origin === 'null';

export type ViewSandboxError = Error & { code?: string };

const toViewSandboxError = (
  name: string | undefined,
  message: string,
  code?: string,
): ViewSandboxError => {
  const error = new Error(message) as ViewSandboxError;
  error.name = name || 'ViewSandboxError';
  error.code = code ?? 'view-sandbox-error';
  return error;
};

const serializeError = (
  error: unknown,
): {
  name: string;
  message: string;
  code?: string;
} => {
  if (error instanceof Error) {
    return {
      name: error.name || 'Error',
      message: error.message || 'View sandbox call failed',
      code:
        typeof (error as unknown as { code?: unknown }).code === 'string'
          ? (error as unknown as { code: string }).code
          : undefined,
    };
  }
  return {
    name: 'Error',
    message: String(error ?? 'View sandbox call failed'),
  };
};

export type ViewSandboxHostOptions = {
  api: NuclearPluginAPI;
  nonce: string;
  viewId: string;
  isTrustedEvent: (event: MessageEvent) => boolean;
  post: (message: ViewHostMessage) => void;
  onReady?: () => void;
  onRendered?: () => void;
  onError?: (error: ViewSandboxError) => void;
};

export class ViewSandboxHost {
  private readonly options: ViewSandboxHostOptions;
  private disposed = false;

  constructor(options: ViewSandboxHostOptions) {
    this.options = options;
  }

  handleMessage(event: MessageEvent): void {
    if (this.disposed || !this.options.isTrustedEvent(event)) {
      return;
    }
    const message = parseViewFrameMessage(
      event.data,
      this.options.nonce,
      this.options.viewId,
    );
    if (!message) {
      return;
    }
    switch (message.type) {
      case 'ready':
        this.options.onReady?.();
        break;
      case 'rendered':
        this.options.onRendered?.();
        break;
      case 'error':
        this.options.onError?.(
          toViewSandboxError(
            message.name,
            message.message,
            'view-sandbox-plugin-error',
          ),
        );
        break;
      case 'api-call': {
        void executeViewSandboxCall(
          this.options.api,
          message.domain,
          message.method,
          message.args,
        ).then(
          (result) => {
            if (this.disposed) {
              return;
            }
            this.options.post({
              channel: VIEW_SANDBOX_CHANNEL,
              type: 'api-result',
              nonce: this.options.nonce,
              requestId: message.requestId,
              ok: true,
              result,
            });
          },
          (error: unknown) => {
            if (this.disposed) {
              return;
            }
            this.options.post({
              channel: VIEW_SANDBOX_CHANNEL,
              type: 'api-result',
              nonce: this.options.nonce,
              requestId: message.requestId,
              ok: false,
              error: serializeError(error),
            });
          },
        );
        break;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
  }
}
