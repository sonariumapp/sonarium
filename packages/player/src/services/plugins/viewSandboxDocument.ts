import reactDomProduction from '../../../node_modules/react-dom/umd/react-dom.production.min.js?raw';
import reactProduction from '../../../node_modules/react/umd/react.production.min.js?raw';
import { VIEW_SANDBOX_CHANNEL } from './viewSandboxProtocol';
import {
  buildViewSandboxRuntimeSource,
  type ViewSandboxPlayback,
} from './viewSandboxRuntime';

const encodeBase64Utf8 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
};

const REACT_SOURCE_BASE64 = encodeBase64Utf8(reactProduction);
const REACT_DOM_SOURCE_BASE64 = encodeBase64Utf8(reactDomProduction);

export type BuildViewSandboxDocumentOptions = {
  nonce: string;
  viewId: string;
  exportName: string;
  params: Record<string, string>;
  theme: Record<string, string>;
  playback: ViewSandboxPlayback;
  code: string;
};

export const VIEW_SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  "font-src 'none'",
  "connect-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const BASE_STYLE = `
html, body, #sonarium-view-root { min-height: 100%; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--background, transparent);
  color: var(--foreground, inherit);
  font-family: var(--font-family, sans-serif);
  padding: 16px;
  box-sizing: border-box;
}
#sonarium-view-root { min-height: 100%; }
.sonarium-view-button {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 0 16px;
  border: var(--border-width, 2px) solid var(--border, currentColor);
  border-radius: var(--radius-md, 6px);
  background: var(--primary, transparent);
  color: var(--primary-foreground, inherit);
  font: inherit;
  cursor: pointer;
}
.sonarium-view-card {
  background: var(--card, transparent);
  color: var(--card-foreground, inherit);
  border: var(--border-width, 2px) solid var(--border, currentColor);
  border-radius: var(--radius-lg, 8px);
  padding: 16px;
}
.sonarium-view-input {
  background: var(--input, transparent);
  color: var(--input-foreground, inherit);
  border: var(--border-width, 2px) solid var(--border, currentColor);
  border-radius: var(--radius-sm, 4px);
  padding: 8px 10px;
  font: inherit;
}
.sonarium-view-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: var(--border-width, 2px) solid var(--border, currentColor);
  border-radius: var(--radius-sm, 4px);
  font-size: 0.75rem;
}
`;

export const buildViewSandboxDocument = (
  options: BuildViewSandboxDocumentOptions,
): string => {
  const runtimeSource = buildViewSandboxRuntimeSource({
    channel: VIEW_SANDBOX_CHANNEL,
    nonce: options.nonce,
    viewId: options.viewId,
    exportName: options.exportName,
    params: options.params,
    theme: options.theme,
    playback: options.playback,
    code: options.code,
    reactSource: REACT_SOURCE_BASE64,
    reactDomSource: REACT_DOM_SOURCE_BASE64,
  });
  if (runtimeSource.includes('</script')) {
    throw new Error('View sandbox runtime contains a closing script tag');
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${VIEW_SANDBOX_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${BASE_STYLE}</style>
</head>
<body>
<div id="sonarium-view-root"></div>
<script>${runtimeSource}</script>
</body>
</html>`;
};
