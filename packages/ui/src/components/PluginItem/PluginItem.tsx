import {
  ArrowUpCircle,
  RotateCw as RotateCwIcon,
  Settings as SettingsIcon,
  Trash as TrashIcon,
  TriangleAlert as TriangleAlertIcon,
} from 'lucide-react';
import { FC, ReactNode } from 'react';

import { cn } from '../../utils';
import { Badge } from '../Badge';
import { Box } from '../Box';
import { Button } from '../Button';

type PluginItemProps = {
  name: string;
  author: string;
  description: string;
  version?: string;
  updateAvailable?: boolean;
  icon?: ReactNode;
  onViewDetails?: () => void;
  className?: string;
  disabled?: boolean;
  warning?: boolean;
  warningText?: string;
  rightAccessory?: ReactNode;
  loadTimeMs?: number;
  onReload?: () => void;
  onRemove?: () => void;
  reloadDisabled?: boolean;
  removeDisabled?: boolean;
  isLoading?: boolean;
  labels?: {
    by?: string;
    updateAvailable?: string;
    details?: string;
    reload?: string;
    remove?: string;
  };
};

export const PluginItem: FC<PluginItemProps> = ({
  name,
  author,
  description,
  version,
  updateAvailable = false,
  icon,
  onViewDetails,
  className,
  disabled = false,
  warning = false,
  warningText,
  rightAccessory,
  loadTimeMs,
  onReload,
  onRemove,
  reloadDisabled = false,
  removeDisabled = false,
  isLoading = false,
  labels = {},
}) => {
  const hasActions = Boolean(onViewDetails || onReload || onRemove);

  return (
    <Box
      data-testid="plugin-item"
      variant={warning ? 'warning' : 'tertiary'}
      className={cn(
        {
          'ring-accent-orange cursor-default ring-2 select-none ring-inset':
            warning,
          'opacity-30': disabled && !isLoading,
        },
        'relative flex min-w-0 flex-col gap-3 overflow-hidden p-3 transition-opacity duration-250 md:p-4',
        className,
      )}
      aria-busy={isLoading}
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <Box
            variant="tertiary"
            className="h-10 w-10 shrink-0 items-center justify-center overflow-hidden p-0 md:h-12 md:w-12"
          >
            {icon}
          </Box>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0">
              <h3
                className="text-foreground truncate text-base leading-tight font-bold select-none md:text-lg"
                data-testid="plugin-name"
              >
                {name}
              </h3>
              <div className="text-muted-foreground truncate text-xs select-none md:text-sm">
                <span className="mr-1 opacity-60">{labels.by ?? 'by'}</span>
                <span data-testid="plugin-author">{author}</span>
              </div>
            </div>
            {rightAccessory && (
              <div
                className={cn(
                  'flex shrink-0 items-center',
                  isLoading && 'pointer-events-none',
                )}
              >
                {rightAccessory}
              </div>
            )}
          </div>

          <p
            data-testid="plugin-description"
            className="text-foreground mt-1 line-clamp-2 text-xs leading-relaxed break-words select-none md:text-sm"
          >
            {description}
          </p>
        </div>
      </div>

      {(version || loadTimeMs || updateAvailable || hasActions) && (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {version && (
              <span data-testid="plugin-version">
                <Badge color="inverted" variant="pill">
                  v{version}
                </Badge>
              </span>
            )}
            {loadTimeMs && (
              <span className="hidden sm:inline-flex">
                <Badge color="purple" variant="pill">
                  {loadTimeMs}ms
                </Badge>
              </span>
            )}
            {updateAvailable && (
              <Badge
                data-testid="plugin-update-available"
                variant="pill"
                color="green"
                className="flex flex-row gap-1"
              >
                <ArrowUpCircle size={12} />
                {labels.updateAvailable ?? 'Update available'}
              </Badge>
            )}
          </div>

          {hasActions && (
            <div className="flex shrink-0 items-center gap-1">
              {onViewDetails && (
                <Button
                  data-testid="plugin-action-view-details"
                  size="icon-sm"
                  onClick={onViewDetails}
                  disabled={disabled || isLoading}
                  aria-label={labels.details ?? 'Plugin details'}
                >
                  <SettingsIcon size={18} />
                </Button>
              )}
              {onReload && !isLoading && (
                <Button
                  data-testid="plugin-action-reload"
                  size="icon-sm"
                  onClick={onReload}
                  disabled={reloadDisabled || disabled}
                  aria-label={labels.reload ?? 'Reload plugin'}
                >
                  <RotateCwIcon size={18} />
                </Button>
              )}
              {onRemove && !isLoading && (
                <Button
                  data-testid="plugin-action-remove"
                  size="icon-sm"
                  intent="danger"
                  onClick={onRemove}
                  disabled={removeDisabled}
                  aria-label={labels.remove ?? 'Remove plugin'}
                >
                  <TrashIcon size={18} />
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {(warning || warningText) && !isLoading && (
        <div className="flex items-center gap-1 text-xs text-orange-300">
          <TriangleAlertIcon size={16} className="shrink-0" />
          <span className="min-w-0 break-words">{warningText}</span>
        </div>
      )}

      {isLoading && (
        <div className="bg-stripes-diagonal absolute right-0 bottom-0 left-0 h-1" />
      )}
    </Box>
  );
};
