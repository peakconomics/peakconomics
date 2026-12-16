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
 * Global decorative backdrop placing solid-filled 5-pointed gold geometric stars
 * peeking from the viewport edges and corners across every page.
 * Non-interactive (`pointer-events-none`) and sits cleanly behind page content (`z-0`).
 */
export function CornerStarsBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 select-none overflow-hidden text-[#DDA84B] dark:text-[#EAB84E]"
    >
      {/* 1. Top-Right Corner: medium star tucked into the top-right corner (~18deg) */}
      <SolidFivePointStar className="absolute -right-6 -top-6 h-16 w-16 rotate-[18deg] opacity-55 sm:-right-5 sm:-top-5 sm:h-20 sm:w-20 sm:opacity-75 lg:-right-4 lg:-top-4 lg:h-24 lg:w-24 lg:opacity-95" />

      {/* 2. Upper-Right Edge: larger bold star peeking from upper-right margin (~-15deg) */}
      <SolidFivePointStar className="absolute -right-12 top-[16%] h-24 w-24 -rotate-[15deg] opacity-40 sm:-right-11 sm:h-28 sm:w-28 sm:opacity-70 lg:-right-10 lg:h-36 lg:w-36 lg:opacity-95 xl:opacity-100" />

      {/* 3. Lower-Right Edge: medium-large star peeking from lower-right margin (~22deg) */}
      <SolidFivePointStar className="absolute -right-11 bottom-[22%] h-20 w-20 rotate-[22deg] opacity-40 sm:-right-10 sm:h-24 sm:w-24 sm:opacity-70 lg:-right-9 lg:h-32 lg:w-32 lg:opacity-95" />

      {/* 4. Bottom-Right Edge: medium star peeking up from the bottom edge (~-12deg) */}
      <SolidFivePointStar className="absolute -bottom-9 right-[20%] h-16 w-16 -rotate-[12deg] opacity-45 sm:-bottom-8 sm:right-[24%] sm:h-20 sm:w-20 sm:opacity-75 lg:h-24 lg:w-24 lg:opacity-95" />

      {/* 5. Upper-Left Edge: medium-large star peeking from upper-left margin (~16deg) */}
      <SolidFivePointStar className="absolute -left-12 top-[24%] h-20 w-20 rotate-[16deg] opacity-40 sm:-left-11 sm:h-24 sm:w-24 sm:opacity-70 lg:-left-10 lg:h-32 lg:w-32 lg:opacity-95" />

      {/* 6. Lower-Left Edge: medium-large star peeking from lower-left margin (~-20deg) */}
      <SolidFivePointStar className="absolute -bottom-6 -left-11 h-20 w-20 -rotate-[20deg] opacity-40 sm:-left-10 sm:bottom-[16%] sm:h-24 sm:w-24 sm:opacity-70 lg:-left-9 lg:h-32 lg:w-32 lg:opacity-95" />

      {/* 7. Top-Edge Accent: small star peeking subtly near the upper edge (~12deg) */}
      <SolidFivePointStar className="absolute -top-4 left-[46%] h-10 w-10 rotate-[12deg] opacity-45 sm:-top-3 sm:h-12 sm:w-12 sm:opacity-70 lg:h-14 lg:w-14 lg:opacity-90" />
    </div>
  );
}
