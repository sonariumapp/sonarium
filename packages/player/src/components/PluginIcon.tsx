import { Puzzle } from 'lucide-react';
import { useState } from 'react';

import { PluginIcon } from '@nuclearplayer/plugin-sdk';

interface PluginIconComponentProps {
  icon: PluginIcon | undefined;
}

export const PluginIconComponent = ({ icon }: PluginIconComponentProps) => {
  const [failed, setFailed] = useState(false);

  if (!icon || typeof icon !== 'object' || failed) {
    return <Puzzle size={24} className="opacity-45" />;
  }

  if (icon.type === 'link' && typeof icon.link === 'string') {
    return (
      <img
        src={icon.link}
        alt="plugin icon"
        className="h-full w-full object-contain"
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  }

  return <Puzzle size={24} className="opacity-45" />;
};
