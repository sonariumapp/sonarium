import { getSetting } from '../stores/settingsStore';

export const MEDIA_SHIELD_SETTING_ID = 'core.privacy.mediaShield';

/**
 * When on (default), Sonarium hides track details from system media surfaces
 * and external controllers: media session metadata, notification, lock screen,
 * widget, Android Auto/Bluetooth metadata and library browsing. Playback
 * controls stay available. Turn it off to show track details on lock screen,
 * car head units or Bluetooth displays.
 */
export const isMediaShieldEnabled = (): boolean => {
  const value = getSetting(MEDIA_SHIELD_SETTING_ID);
  return value !== false;
};
