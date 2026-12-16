import React from 'react';

const FIVE_POINT_STAR_POINTS =
  '50,2 60.87,35.03 95.65,35.17 67.59,55.72 78.21,88.83 50,68.5 21.79,88.83 32.41,55.72 4.35,35.17 39.13,35.03';

function SolidFivePointStar({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <polygon points={FIVE_POINT_STAR_POINTS} fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Subtle editorial corner accent placing 4 large, solid-filled 5-pointed gold stars
 * deeply cropped into the four corners of the page canvas below the navbar.
 * Scrolls naturally with the page (`absolute inset-0`) and stays non-interactive (`z-0`).
 */
export function CornerStarsBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 select-none overflow-hidden text-[#DDA84B] opacity-[0.16] dark:text-[#EAB84E] dark:opacity-[0.12]"
    >
      {/* Top-Left Corner */}
      <SolidFivePointStar className="absolute -left-16 -top-16 h-36 w-36 rotate-[18deg] sm:-left-20 sm:-top-20 sm:h-44 sm:w-44 lg:-left-24 lg:-top-24 lg:h-56 lg:w-56" />

      {/* Top-Right Corner */}
      <SolidFivePointStar className="absolute -right-16 -top-16 h-40 w-40 -rotate-[14deg] sm:-right-20 sm:-top-20 sm:h-48 sm:w-48 lg:-right-24 lg:-top-28 lg:h-64 lg:w-64" />

      {/* Bottom-Left Corner */}
      <SolidFivePointStar className="absolute -bottom-16 -left-16 h-36 w-36 -rotate-[20deg] sm:-bottom-20 sm:-left-20 sm:h-48 sm:w-48 lg:-bottom-28 lg:-left-24 lg:h-60 lg:w-60" />

      {/* Bottom-Right Corner */}
      <SolidFivePointStar className="absolute -bottom-20 -right-16 h-44 w-44 rotate-[15deg] sm:-bottom-24 sm:-right-20 sm:h-56 sm:w-56 lg:-bottom-32 lg:-right-28 lg:h-72 lg:w-72" />
    </div>
  );
}
