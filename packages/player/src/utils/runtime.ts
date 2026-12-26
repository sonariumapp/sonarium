/**
 * Detects Android (Tauri mobile WebView) via the user agent.
 */
export const isAndroidRuntime = (
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean => /Android/i.test(userAgent);
