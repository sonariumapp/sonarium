export type AndroidPermissionBridge = {
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => boolean;
  openNotificationSettings?: () => boolean;
  hasLocalAudioPermission?: () => boolean;
  requestLocalAudioPermission?: () => boolean;
  openAppSettings?: () => boolean;
};

export type PermissionAction =
  'granted' | 'requested' | 'settings' | 'unavailable';

const resolveBridge = (
  bridge?: AndroidPermissionBridge | null,
): AndroidPermissionBridge | undefined => {
  if (bridge) {
    return bridge;
  }
  if (typeof window === 'undefined') {
    return undefined;
  }
  return window.SonariumAndroid as AndroidPermissionBridge | undefined;
};

const safeCall = (fn?: () => boolean): boolean | undefined => {
  if (typeof fn !== 'function') {
    return undefined;
  }
  try {
    return fn();
  } catch {
    return undefined;
  }
};

export const readNotificationPermission = (
  bridge?: AndroidPermissionBridge | null,
): boolean | null => {
  const value = safeCall(resolveBridge(bridge)?.hasNotificationPermission);
  return typeof value === 'boolean' ? value : null;
};

export const readLocalAudioPermission = (
  bridge?: AndroidPermissionBridge | null,
): boolean | null => {
  const value = safeCall(resolveBridge(bridge)?.hasLocalAudioPermission);
  return typeof value === 'boolean' ? value : null;
};

const openNotificationSettings = (
  bridge: AndroidPermissionBridge,
): PermissionAction =>
  safeCall(bridge.openNotificationSettings) === true
    ? 'settings'
    : 'unavailable';

export const requestNotificationPermission = (
  bridge?: AndroidPermissionBridge | null,
  preferSettings = false,
): PermissionAction => {
  const target = resolveBridge(bridge);
  if (!target) {
    return 'unavailable';
  }
  const granted = readNotificationPermission(target);
  if (granted === null) {
    return 'unavailable';
  }
  if (granted) {
    return 'granted';
  }
  if (preferSettings) {
    return openNotificationSettings(target);
  }
  const requested = safeCall(target.requestNotificationPermission);
  if (requested === true) {
    return 'requested';
  }
  if (requested === false) {
    return openNotificationSettings(target);
  }
  return openNotificationSettings(target);
};

export const requestLocalAudioPermission = (
  bridge?: AndroidPermissionBridge | null,
): PermissionAction => {
  const target = resolveBridge(bridge);
  if (!target) {
    return 'unavailable';
  }
  const granted = readLocalAudioPermission(target);
  if (granted === null) {
    return 'unavailable';
  }
  if (granted) {
    return 'granted';
  }
  if (safeCall(target.requestLocalAudioPermission) === true) {
    return 'requested';
  }
  return safeCall(target.openAppSettings) === true ? 'settings' : 'unavailable';
};
