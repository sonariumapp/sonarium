import { FC } from 'react';

import type {
  EnumSettingDefinition,
  NumberWidget,
  SettingDefinition,
  SettingValue,
} from '@nuclearplayer/plugin-sdk';
import { getBasicThemeModes } from '@nuclearplayer/themes';

import { useThemeStore } from '../../stores/themeStore';
import { CustomWidgetField } from './CustomWidgetField';
import { InfoField } from './InfoField';
import { NumberInputField } from './NumberInputField';
import { SelectField } from './SelectField';
import { SliderField } from './SliderField';
import { TextareaField } from './TextareaField';
import { TextField } from './TextField';
import { ToggleField } from './ToggleField';
import { useSettingTranslation } from './useSettingTranslation';

type SettingFieldProps = {
  definition: SettingDefinition;
  value: SettingValue | undefined;
  setValue: (v: SettingValue) => void;
};

export const SettingField: FC<SettingFieldProps> = ({
  definition,
  value,
  setValue,
}) => {
  const activeTheme = useThemeStore((state) => state.activeTheme);
  const {
    title: label,
    description,
    translateField,
  } = useSettingTranslation(definition);
  const supportedModes =
    activeTheme.type === 'basic'
      ? getBasicThemeModes(activeTheme.id)
      : (['light', 'dark'] as const);

  if (definition.kind === 'custom') {
    return (
      <CustomWidgetField
        definition={definition}
        value={value}
        setValue={setValue}
      />
    );
  }

  const widgetType = definition.widget?.type;
  const enumOptions =
    isEnumDefinition(definition) && Array.isArray(definition.options)
      ? definition.options.filter((option) => {
          const record = option as unknown;
          return (
            typeof record === 'object' &&
            record !== null &&
            typeof (record as { value?: unknown }).value === 'string'
          );
        })
      : [];

  const renderers: Record<string, () => JSX.Element> = {
    toggle: () => (
      <ToggleField
        label={label}
        description={description}
        value={Boolean(value)}
        setValue={(v) => setValue(v)}
      />
    ),
    'number-input': () => (
      <NumberInputField
        label={label}
        description={description}
        value={value as number | string | undefined}
        setValue={(v) => setValue(v)}
      />
    ),
    slider: () => {
      const DEFAULT_MIN = 0;
      const DEFAULT_MAX = 100;
      const DEFAULT_STEP = 1;
      const widget = definition.widget as NumberWidget & {
        startLabel?: string;
        endLabel?: string;
      };
      const min = widget?.min ?? DEFAULT_MIN;
      const max = widget?.max ?? DEFAULT_MAX;
      const step = widget?.step ?? DEFAULT_STEP;
      const unit = widget?.unit;
      return (
        <SliderField
          label={label}
          description={description}
          value={Number(value ?? 0)}
          setValue={(v) => setValue(v)}
          min={min}
          max={max}
          step={step}
          unit={unit}
          startLabel={translateField(widget?.startLabel)}
          endLabel={translateField(widget?.endLabel)}
        />
      );
    },
    select: () => (
      <SelectField
        label={label}
        description={description}
        value={String(value ?? '')}
        setValue={(v) => setValue(v)}
        options={enumOptions
          .filter(
            (o) =>
              definition.id !== 'theme.mode' ||
              o.value === 'system' ||
              (supportedModes as readonly string[]).includes(o.value),
          )
          .map((o) => ({
            id: o.value,
            label: translateField(o.label) ?? o.label,
          }))}
      />
    ),
    radio: () => (
      <SelectField
        label={label}
        description={description}
        value={String(value ?? '')}
        setValue={(v) => setValue(v)}
        options={enumOptions.map((o) => ({
          id: o.value,
          label: translateField(o.label) ?? o.label,
        }))}
      />
    ),
    password: () => (
      <TextField
        label={label}
        description={description}
        value={String(value ?? '')}
        setValue={(v) => setValue(v)}
        placeholder={
          (definition.widget as { placeholder?: string } | undefined)
            ?.placeholder
        }
        variant="password"
      />
    ),
    text: () => (
      <TextField
        label={label}
        description={description}
        value={String(value ?? '')}
        setValue={(v) => setValue(v)}
        placeholder={
          (definition.widget as { placeholder?: string } | undefined)
            ?.placeholder
        }
        variant="text"
      />
    ),
    textarea: () => (
      <TextareaField
        label={label}
        description={description}
        value={String(value ?? '')}
        setValue={(v) => setValue(v)}
      />
    ),
    info: () => (
      <InfoField
        label={label}
        description={description}
        value={String(value ?? '')}
      />
    ),
  };

  const renderer = widgetType ? renderers[widgetType] : renderers.text;
  return renderer ? renderer() : null;
};

const isEnumDefinition = (
  def: SettingDefinition,
): def is EnumSettingDefinition => def.kind === 'enum';
