import { DialogTitle as HeadlessDialogTitle } from '@headlessui/react';
import { FC, PropsWithChildren } from 'react';

export const DialogTitle: FC<PropsWithChildren> = ({ children }) => (
  <HeadlessDialogTitle className="text-foreground pe-8 text-lg font-bold break-words">
    {children}
  </HeadlessDialogTitle>
);
