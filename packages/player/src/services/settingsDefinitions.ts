import type {
  EnumSettingDefinition,
  SettingDefinition,
  SettingSource,
  SettingValue,
} from '@nuclearplayer/plugin-sdk';

import { finiteNumber, isRecord } from '../utils/persistedData';

const STRING_WIDGET_TYPES = new Set(['text', 'password', 'textarea', 'info']);
const ENUM_WIDGET_TYPES = new Set(['select', 'radio']);
const NUMBER_WIDGET_TYPES = new Set(['slider', 'number-input']);
const STRING_FORMATS = new Set(['text', 'url', 'path', 'token', 'language']);

const baseDefinition = (raw: Record<string, unknown>) => {
  const id = raw.id;
  if (typeof id !== 'string' || id.trim().length === 0) {
    return null;
  }
  const category =
    typeof raw.category === 'string' && raw.category.trim().length > 0
      ? raw.category
      : 'general';
  return {
    id,
    title:
      typeof raw.title === 'string' && raw.title.trim().length > 0
        ? raw.title
        : id,
    category,
    ...(typeof raw.description === 'string'
      ? { description: raw.description }
      : {}),
    ...(typeof raw.hidden === 'boolean' ? { hidden: raw.hidden } : {}),
  };
};

const normalizeStringWidget = (value: unknown) => {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return undefined;
  }
  if (!STRING_WIDGET_TYPES.has(value.type)) {
    return undefined;
  }
  if (value.type === 'info') {
    return { type: 'info' as const };
  }
  return {
    type: value.type as 'text' | 'password' | 'textarea',
    ...(typeof value.placeholder === 'string'
      ? { placeholder: value.placeholder }
      : {}),
    ...(finiteNumber(value.rows) !== undefined
      ? { rows: finiteNumber(value.rows) }
      : {}),
  };
};

const normalizeNumberWidget = (value: unknown) => {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return undefined;
  }
  if (!NUMBER_WIDGET_TYPES.has(value.type)) {
    return undefined;
  }
  const min = finiteNumber(value.min);
  const max = finiteNumber(value.max);
  const step = finiteNumber(value.step);
  const base = {
    type: value.type as 'slider' | 'number-input',
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(typeof value.unit === 'string' ? { unit: value.unit } : {}),
  };
  if (value.type === 'slider') {
    return {
      ...base,
      ...(typeof value.startLabel === 'string'
        ? { startLabel: value.startLabel }
        : {}),
      ...(typeof value.endLabel === 'string'
        ? { endLabel: value.endLabel }
        : {}),
    };
  }
  return base;
};

const normalizeEnumWidget = (value: unknown) => {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return undefined;
  }
  return ENUM_WIDGET_TYPES.has(value.type)
    ? { type: value.type as 'select' | 'radio' }
    : undefined;
};

const normalizeDefault = (value: unknown): SettingValue | undefined =>
  value === undefined ? undefined : (value as SettingValue);

export const normalizeSettingDefinition = (
  raw: unknown,
  source: SettingSource,
): SettingDefinition | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const base = baseDefinition(raw);
  if (!base) {
    return null;
  }
  const kind = raw.kind;
  if (kind === 'boolean') {
    const widget =
      isRecord(raw.widget) && raw.widget.type === 'toggle'
        ? { type: 'toggle' as const }
        : undefined;
    return {
      ...base,
      kind,
      ...(typeof raw.default === 'boolean' ? { default: raw.default } : {}),
      ...(widget ? { widget } : {}),
      source,
    };
  }
  if (kind === 'number') {
    const widget = normalizeNumberWidget(raw.widget);
    const min = finiteNumber(raw.min);
    const max = finiteNumber(raw.max);
    const step = finiteNumber(raw.step);
    return {
      ...base,
      kind,
      ...(finiteNumber(raw.default) !== undefined
        ? { default: finiteNumber(raw.default) }
        : {}),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(step !== undefined ? { step } : {}),
      ...(typeof raw.unit === 'string' ? { unit: raw.unit } : {}),
      ...(widget ? { widget } : {}),
      source,
    };
  }
  if (kind === 'string') {
    const widget = normalizeStringWidget(raw.widget);
    const maxLength = finiteNumber(raw.maxLength);
    const minLength = finiteNumber(raw.minLength);
    return {
      ...base,
      kind,
      ...(typeof raw.default === 'string' ? { default: raw.default } : {}),
      ...(typeof raw.format === 'string' && STRING_FORMATS.has(raw.format)
        ? {
            format: raw.format as
              'text' | 'url' | 'path' | 'token' | 'language',
          }
        : {}),
      ...(typeof raw.pattern === 'string' ? { pattern: raw.pattern } : {}),
      ...(minLength !== undefined ? { minLength } : {}),
      ...(maxLength !== undefined ? { maxLength } : {}),
      ...(widget ? { widget } : {}),
      source,
    };
  }
  if (kind === 'enum') {
    if (!Array.isArray(raw.options)) {
      return null;
    }
    const options = raw.options.flatMap(
      (option): EnumSettingDefinition['options'] => {
        if (!isRecord(option) || typeof option.value !== 'string') {
          return [];
        }
        return [
          {
            value: option.value,
            label:
              typeof option.label === 'string' ? option.label : option.value,
          },
        ];
      },
    );
    const widget = normalizeEnumWidget(raw.widget);
    return {
      ...base,
      kind,
      options,
      ...(typeof raw.default === 'string' ? { default: raw.default } : {}),
      ...(widget ? { widget } : {}),
      source,
    };
  }
  if (kind === 'custom') {
    if (
      source.type !== 'plugin' ||
      typeof raw.widgetId !== 'string' ||
      raw.widgetId.trim().length === 0
    ) {
      return null;
    }
    const defaultValue = normalizeDefault(raw.default);
    return {
      ...base,
      kind,
      widgetId: raw.widgetId,
      ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      source,
    };
  }
  return null;
};
