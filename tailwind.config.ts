import type { Config } from 'tailwindcss';

const rgb = (v: string) => `rgb(var(--${v}) / <alpha-value>)`;

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        serif: ['var(--font-serif)'],
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      colors: {
        canvas: rgb('canvas'),
        nav: rgb('nav'),
        navline: rgb('navline'),
        hero: rgb('hero'),
        panel: rgb('panel'),
        'panel-alt': rgb('panel-alt'),
        line: rgb('line'),
        fg: rgb('fg'),
        muted: rgb('muted'),
        link: rgb('link'),
        accent: rgb('accent'),
        'accent-hover': rgb('accent-hover'),
        ghost: rgb('ghost'),
        ghostline: rgb('ghostline'),
        ac: rgb('ac'),
        wa: rgb('wa'),
        pr: rgb('pr'),
      },
    },
  },
  plugins: [],
};

export default config;
