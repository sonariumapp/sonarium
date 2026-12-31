import { HeaderContext } from '@tanstack/react-table';
import { SortAsc, SortDesc } from 'lucide-react';
import { PropsWithChildren, useCallback } from 'react';

import { Track } from '@nuclearplayer/model';
import { cn } from '@nuclearplayer/ui';

type HeaderValue = string | undefined;

export function TextHeader<T extends Track>({
  children,
  context,
  className,
}: PropsWithChildren<{
  context: HeaderContext<T, HeaderValue>;
  className?: string;
}>) {
  const { getCanSort, getIsSorted, toggleSorting } = context.column;

  const isSorted = getIsSorted();
  const canSort = getCanSort();

  const onClick = useCallback(() => {
    if (canSort) {
      toggleSorting();
    }
  }, []);

  const sortState =
    isSorted === 'asc'
      ? 'ascending'
      : isSorted === 'desc'
        ? 'descending'
        : canSort
          ? 'none'
          : undefined;

  const content = (
    <>
      {children}
      {isSorted === 'desc' && <SortDesc className="ms-1 h-4 w-4" />}
      {isSorted === 'asc' && <SortAsc className="ms-1 h-4 w-4" />}
    </>
  );

  return (
    <th
      role="columnheader"
      aria-sort={sortState}
      className={cn('px-2 text-start', className)}
    >
      {canSort ? (
        <button
          type="button"
          className="flex min-h-11 w-full cursor-pointer items-center text-start md:min-h-0"
          onClick={onClick}
        >
          {content}
        </button>
      ) : (
        <span className="flex items-center">{content}</span>
      )}
    </th>
  );
}
