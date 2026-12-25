import { FC } from 'react';

import { Input } from '@nuclearplayer/ui';

type Props = {
  label: string;
  description?: string;
  value: string | undefined;
  setValue: (v: string) => void;
  placeholder?: string;
  variant?: 'text' | 'password';
};

export const TextField: FC<Props> = ({
  label,
  description,
  value,
  setValue,
  placeholder,
  variant = 'text',
}) => (
  <Input
    variant={variant}
    label={label}
    description={description}
    value={value ?? ''}
    placeholder={placeholder}
    onChange={(e) => setValue(e.target.value)}
  />
);
