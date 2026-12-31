import { afterEach, describe, expect, it } from 'vitest';

import {
  buildXiaomiFallbackGuideHtml,
  formatHyperOsVersion,
  formatMiuiVersion,
  isMiuiFamily,
  miuiLabel,
  parseVendorInfo,
  readVendorInfo,
  type VendorInfo,
} from './miuiSupport';

const redmiInfo: VendorInfo = {
  manufacturer: 'Xiaomi',
  brand: 'Redmi',
  sdkInt: 33,
  isXiaomi: true,
  isMiui: true,
  isHyperOs: false,
  miuiVersion: 'V140',
  hyperOsVersion: '',
};

const hyperOsInfo: VendorInfo = {
  manufacturer: 'Xiaomi',
  brand: 'Xiaomi',
  sdkInt: 34,
  isXiaomi: true,
  isMiui: false,
  isHyperOs: true,
  miuiVersion: '',
  hyperOsVersion: 'OS1.0.5.0.TKLEUXM',
};

describe('miuiSupport', () => {
  afterEach(() => {
    delete window.SonariumAndroid;
  });

  it('parses bridge vendor info for a MIUI 14 Redmi on Android 13', () => {
    expect(parseVendorInfo(JSON.stringify(redmiInfo))).toEqual(redmiInfo);
  });

  it('rejects malformed or empty bridge output', () => {
    expect(parseVendorInfo('{bad')).toBeNull();
    expect(parseVendorInfo('')).toBeNull();
    expect(parseVendorInfo('{}')).toBeNull();
    expect(parseVendorInfo(null)).toBeNull();
  });

  it('tolerates a missing or throwing bridge', () => {
    expect(readVendorInfo()).toBeNull();
    window.SonariumAndroid = {
      getVendorInfo: () => {
        throw new Error('bridge down');
      },
    };
    expect(readVendorInfo()).toBeNull();
    window.SonariumAndroid = {
      getVendorInfo: () => JSON.stringify(hyperOsInfo),
    };
    expect(readVendorInfo()).toEqual(hyperOsInfo);
  });

  it('formats MIUI and HyperOS version labels', () => {
    expect(formatMiuiVersion('V140')).toBe('14.0');
    expect(formatMiuiVersion('V125')).toBe('12.5');
    expect(formatMiuiVersion('V13')).toBe('13');
    expect(formatMiuiVersion('14')).toBe('14');
    expect(formatHyperOsVersion('OS1.0.5.0.TKLEUXM')).toBe('1.0.5.0.TKLEUXM');
    expect(miuiLabel(redmiInfo)).toBe('MIUI 14.0');
    expect(miuiLabel(hyperOsInfo)).toBe('HyperOS 1.0.5.0.TKLEUXM');
    expect(
      miuiLabel({
        ...redmiInfo,
        isMiui: false,
        miuiVersion: '',
      }),
    ).toBe('Xiaomi');
    expect(miuiLabel(redmiInfo)).not.toBeNull();
  });

  it('only treats xiaomi, miui and hyperos vendors as miui family', () => {
    expect(isMiuiFamily(redmiInfo)).toBe(true);
    expect(isMiuiFamily(hyperOsInfo)).toBe(true);
    expect(
      isMiuiFamily({
        manufacturer: 'Google',
        brand: 'google',
        sdkInt: 33,
        isXiaomi: false,
        isMiui: false,
        isHyperOs: false,
        miuiVersion: '',
        hyperOsVersion: '',
      }),
    ).toBe(false);
    expect(miuiLabel(null)).toBeNull();
  });

  it('builds local xiaomi fallback steps without unsafe markup', () => {
    const html = buildXiaomiFallbackGuideHtml();
    expect(html).toContain('Autostart');
    expect(html).toContain('Battery saver');
    expect(html).toContain('Recent apps');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('\u2014');
  });
});
