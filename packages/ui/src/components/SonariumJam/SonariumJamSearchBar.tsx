import { Search, X } from 'lucide-react';
import { ChangeEvent, FC } from 'react';

import { cn } from '../../utils';

export type SonariumJamSearchBarLabels = {
  placeholder: string;
  clear?: string;
};

export type SonariumJamSearchBarProps = {
  value: string;
  onChange: (value: string) => void;
  labels: SonariumJamSearchBarLabels;
  className?: string;
};

export const SonariumJamSearchBar: FC<SonariumJamSearchBarProps> = ({
  value,
  onChange,
  labels,
  className,
}) => {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.value);
  };

  const handleClear = () => {
    onChange('');
  };

  return (
    <div
      className={cn(
        'border-border flex min-w-0 flex-1 items-center gap-2 self-stretch border-t-(length:--border-width) px-3 py-3 sm:border-x-(length:--border-width) sm:border-t-0 sm:py-0',
        className,
      )}
      data-testid="jam-search-bar"
    >
      <Search className="size-5 shrink-0 opacity-60" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={handleChange}
        placeholder={labels.placeholder}
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="text-foreground placeholder:text-input-foreground/70 min-w-0 flex-1 bg-transparent font-semibold outline-none [&::-webkit-search-cancel-button]:appearance-none"
        data-testid="jam-search-input"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={handleClear}
          aria-label={labels.clear ?? 'Clear search'}
          className="relative flex size-5 shrink-0 items-center justify-center opacity-70 transition-opacity after:absolute after:-inset-3 after:content-[''] hover:opacity-100"
          data-testid="jam-search-clear"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
