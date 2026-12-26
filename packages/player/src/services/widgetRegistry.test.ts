import type { CustomWidgetComponent } from '@nuclearplayer/plugin-sdk';

import { createWidgetRegistry } from './widgetRegistry';

const FakeWidget: CustomWidgetComponent = () => null;
const AnotherFakeWidget: CustomWidgetComponent = () => null;

describe('WidgetRegistry', () => {
  it('registers and retrieves a widget', () => {
    const registry = createWidgetRegistry();

    registry.register('lastfm', 'auth', FakeWidget);

    expect(registry.get('lastfm', 'auth')).toBe(FakeWidget);
  });

  it('returns undefined for unregistered widgets', () => {
    const registry = createWidgetRegistry();

    expect(registry.get('lastfm', 'auth')).toBeUndefined();
  });

  it('unregisters a widget', () => {
    const registry = createWidgetRegistry();

    registry.register('lastfm', 'auth', FakeWidget);
    registry.unregister('lastfm', 'auth');

    expect(registry.get('lastfm', 'auth')).toBeUndefined();
  });

  it('namespaces widgets by plugin ID', () => {
    const registry = createWidgetRegistry();

    registry.register('lastfm', 'auth', FakeWidget);
    registry.register('listenbrainz', 'auth', AnotherFakeWidget);

    expect(registry.get('lastfm', 'auth')).toBe(FakeWidget);
    expect(registry.get('listenbrainz', 'auth')).toBe(AnotherFakeWidget);
  });

  it('unregisters all widgets for one plugin without touching others', () => {
    const registry = createWidgetRegistry();

    registry.register('lastfm', 'auth', FakeWidget);
    registry.register('lastfm', 'settings', AnotherFakeWidget);
    registry.register('listenbrainz', 'auth', FakeWidget);
    registry.register('lastfm.extra', 'auth', FakeWidget);

    registry.unregisterPlugin('lastfm');

    expect(registry.get('lastfm', 'auth')).toBeUndefined();
    expect(registry.get('lastfm', 'settings')).toBeUndefined();
    expect(registry.get('listenbrainz', 'auth')).toBe(FakeWidget);
    expect(registry.get('lastfm.extra', 'auth')).toBe(FakeWidget);
  });

  it('isolates widgets between registry instances', () => {
    const registryA = createWidgetRegistry();
    const registryB = createWidgetRegistry();

    registryA.register('lastfm', 'auth', FakeWidget);

    expect(registryB.get('lastfm', 'auth')).toBeUndefined();
  });
});
