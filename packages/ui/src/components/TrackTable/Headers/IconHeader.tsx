import { HeaderContext } from '@tanstack/react-table';
import { LucideProps, SortAsc, SortDesc } from 'lucide-react';
import { FC, useCallback } from 'react';

import { Artwork, Track } from '@nuclearplayer/model';

type HeaderValue = string | number | Artwork;

export function IconHeader<T extends Track>({
  Icon,
  context,
  label,
}: {
  Icon: FC<LucideProps>;
  context: HeaderContext<T, HeaderValue>;
  label?: string;
}) {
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
      <Icon className="h-4 w-4" aria-hidden="true" />
      {isSorted === 'desc' && (
        <SortDesc className="ms-1 h-4 w-4" aria-hidden="true" />
      )}
      {isSorted === 'asc' && (
        <SortAsc className="ms-1 h-4 w-4" aria-hidden="true" />
      )}
    </>
  );

  return (
    <th role="columnheader" aria-sort={sortState} className="w-10 text-center">
      {canSort ? (
        <button
          type="button"
          aria-label={label}
          className="flex min-h-11 w-full cursor-pointer items-center justify-center md:min-h-0"
          onClick={onClick}
        >
          {content}
        </button>
      ) : (
        <span className="flex w-full items-center justify-center">
          {content}
        </span>
      )}
    </th>
  );
}
