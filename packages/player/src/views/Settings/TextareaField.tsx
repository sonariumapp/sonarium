import { useId } from 'react';

import { Textarea } from '@nuclearplayer/ui';

type Props = {
  label: string;
  description?: string;
  value: string | undefined;
  setValue: (v: string) => void;
};

export const TextareaField = ({
  label,
  description,
  value,
  setValue,
}: Props) => {
  const reactId = useId();
  const inputId = `textarea-${reactId}`;
  const descriptionId = `${inputId}-description`;

  return (
    <div className="flex w-full flex-col gap-2">
      <label
        htmlFor={inputId}
        className="text-foreground text-sm font-semibold"
      >
        {label}
      </label>
      <Textarea
        id={inputId}
        rows={4}
        value={value ?? ''}
        aria-describedby={description ? descriptionId : undefined}
        onChange={(e) => setValue(e.target.value)}
      />
      {description && (
        <p
          id={descriptionId}
          className="text-muted-foreground text-sm select-none"
        >
          {description}
        </p>
      )}
    </div>
  );
};
