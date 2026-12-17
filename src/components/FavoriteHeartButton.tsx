import React from 'react';

interface FavoriteHeartButtonProps {
  isFavorite: boolean;
  onToggle: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  ariaLabel?: string;
  className?: string;
}

export const FavoriteHeartButton: React.FC<FavoriteHeartButtonProps> = ({
  isFavorite,
  onToggle,
  title,
  ariaLabel,
  className = '',
}) => {
  const defaultLabel = isFavorite ? 'Defterimden çıkar' : 'Defterime ekle';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e);
      }}
      aria-label={ariaLabel || defaultLabel}
      aria-pressed={isFavorite}
      title={title || defaultLabel}
      className={`w-10 h-10 flex items-center justify-center shrink-0 p-0 rounded-xl cursor-pointer transition-opacity hover:opacity-85 ${className}`}
    >
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill={isFavorite ? '#dc2626' : '#ffffff'}
        stroke="#dc2626"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-6 h-6 shrink-0"
        aria-hidden="true"
      >
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
      </svg>
    </button>
  );
};
