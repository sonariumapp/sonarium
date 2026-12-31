import { FC, useEffect, useMemo, useRef, useState } from 'react';

import { i18n } from '@nuclearplayer/i18n';
import type {
  CustomViewDefinition,
  NuclearPluginAPI,
} from '@nuclearplayer/plugin-sdk';

import { handleCustomViewCrash } from '../../services/customViewCrash';
import { buildViewSandboxDocument } from '../../services/plugins/viewSandboxDocument';
import {
  isViewSandboxMessageEvent,
  ViewSandboxHost,
} from '../../services/plugins/viewSandboxHost';
import {
  VIEW_SANDBOX_CHANNEL,
  type ViewHostMessage,
} from '../../services/plugins/viewSandboxProtocol';
import {
  collectViewThemeTokens,
  readViewPlaybackState,
} from '../../services/plugins/viewSandboxState';
import { useSoundStore } from '../../stores/soundStore';

export const VIEW_SANDBOX_LOAD_TIMEOUT_MS = 8000;

const createNonce = (): string => {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

type SandboxedViewFrameProps = {
  pluginId: string;
  pluginName: string;
  view: CustomViewDefinition;
  exportName: string;
  params: Record<string, string>;
  api: NuclearPluginAPI;
};

type FrameStatus = 'loading' | 'ready' | 'rendered' | 'failed';

export const SandboxedViewFrame: FC<SandboxedViewFrameProps> = ({
  pluginId,
  pluginName,
  view,
  exportName,
  params,
  api,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<FrameStatus>('loading');
  const sourceCode = view.sandbox?.code ?? '';
  // A changed view source or an explicit retry starts a fresh sandbox.
  const nonce = useMemo(() => createNonce(), [sourceCode, retryCount]);
  const paramsJson = JSON.stringify(params);
  const stableParams = useMemo(
    () => JSON.parse(paramsJson) as Record<string, string>,
    [paramsJson],
  );
  const documentSource = useMemo(
    () =>
      buildViewSandboxDocument({
        nonce,
        viewId: view.id,
        exportName,
        params: stableParams,
        theme: collectViewThemeTokens(),
        playback: readViewPlaybackState(),
        code: sourceCode,
      }),
    [nonce, view.id, exportName, stableParams, sourceCode],
  );

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) {
      return;
    }
    let disposed = false;
    let rendered = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const post = (message: ViewHostMessage) => {
      if (disposed) {
        return;
      }
      const target = iframe.contentWindow;
      if (!target) {
        return;
      }
      try {
        target.postMessage(message, '*');
      } catch {
        // The frame went away while posting; cleanup runs through unmount.
      }
    };

    const sendState = () => {
      post({
        channel: VIEW_SANDBOX_CHANNEL,
        type: 'state',
        nonce,
        theme: collectViewThemeTokens(),
        playback: readViewPlaybackState(),
      });
    };

    const host = new ViewSandboxHost({
      api,
      nonce,
      viewId: view.id,
      isTrustedEvent: (event) =>
        isViewSandboxMessageEvent(event, iframe.contentWindow),
      post,
      onReady: () => {
        if (!disposed) {
          setStatus((current) => (current === 'loading' ? 'ready' : current));
        }
        sendState();
      },
      onRendered: () => {
        rendered = true;
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (!disposed) {
          setStatus('rendered');
        }
      },
      onError: (error) => {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        handleCustomViewCrash(pluginId, view.id, error);
      },
    });

    const handleMessage = (event: MessageEvent) => {
      host.handleMessage(event);
    };
    const handleLoad = () => {
      sendState();
    };
    window.addEventListener('message', handleMessage);
    iframe.addEventListener('load', handleLoad);
    timer = setTimeout(() => {
      if (!disposed && !rendered) {
        setStatus('failed');
      }
    }, VIEW_SANDBOX_LOAD_TIMEOUT_MS);

    return () => {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
      }
      window.removeEventListener('message', handleMessage);
      iframe.removeEventListener('load', handleLoad);
      const target = iframe.contentWindow;
      if (target) {
        try {
          target.postMessage(
            {
              channel: VIEW_SANDBOX_CHANNEL,
              type: 'dispose',
              nonce,
            },
            '*',
          );
        } catch {
          // The frame is already gone.
        }
      }
      host.dispose();
    };
  }, [api, documentSource, nonce, pluginId, view.id]);

  useEffect(() => {
    const postState = () => {
      const target = iframeRef.current?.contentWindow;
      if (!target) {
        return;
      }
      try {
        target.postMessage(
          {
            channel: VIEW_SANDBOX_CHANNEL,
            type: 'state',
            nonce,
            theme: collectViewThemeTokens(),
            playback: readViewPlaybackState(),
          },
          '*',
        );
      } catch {
        // Ignored; the load/ready handlers will resend state after reload.
      }
    };

    const unsubscribe = useSoundStore.subscribe((state, previous) => {
      if (
        state.status !== previous.status ||
        state.seek !== previous.seek ||
        state.duration !== previous.duration
      ) {
        postState();
      }
    });
    const observer =
      typeof MutationObserver === 'function'
        ? new MutationObserver(postState)
        : undefined;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-theme-id', 'class', 'style'],
    });
    return () => {
      unsubscribe();
      observer?.disconnect();
    };
  }, [nonce]);

  const retry = () => {
    setStatus('loading');
    setRetryCount((count) => count + 1);
  };

  return (
    <div
      data-testid="sandboxed-view-frame"
      className="relative h-full min-h-[320px] w-full"
    >
      <iframe
        key={nonce}
        ref={iframeRef}
        data-testid="sandboxed-view-iframe"
        title={`${view.title} (${pluginName})`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={documentSource}
        className="h-full min-h-[320px] w-full border-0 bg-transparent"
      />
      {status === 'loading' && (
        <div
          role="status"
          className="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-sm"
        >
          {i18n.t('common:actions.loading')}
        </div>
      )}
      {status === 'failed' && (
        <div
          role="alert"
          data-testid="sandboxed-view-error"
          className="bg-background absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <p className="text-foreground font-bold">
            {i18n.t('common:errorRoute.title')}
          </p>
          <p className="text-muted-foreground max-w-md text-sm">
            {`${view.title} from ${pluginName} did not start in its sandbox.`}
          </p>
          <button
            type="button"
            onClick={retry}
            className="surface-primary border-border cursor-pointer rounded-md border-(length:--border-width) px-4 py-2 text-sm"
          >
            {i18n.t('common:actions.retry')}
          </button>
        </div>
      )}
    </div>
  );
};
