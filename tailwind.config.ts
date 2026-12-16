import type { Config } from 'tailwindcss';

const rgb = (v: string) => `rgb(var(--${v}) / <alpha-value>)`;

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        serif: ['var(--font-serif)', 'Georgia', 'Times New Roman', 'serif'],
        sans: ['var(--font-sans)', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        canvas: rgb('canvas'),
        nav: rgb('nav'),
        navline: rgb('navline'),
        hero: rgb('hero'),
        panel: rgb('panel'),
        'panel-alt': rgb('panel-alt'),
        line: rgb('line'),
        'line-strong': rgb('line-strong'),
        fg: rgb('fg'),
        muted: rgb('muted'),
        subtle: rgb('subtle'),
        link: rgb('link'),
        accent: rgb('accent'),
        'accent-hover': rgb('accent-hover'),
        olive: rgb('olive'),
        'olive-hover': rgb('olive-hover'),
        gold: rgb('gold'),
        'gold-hover': rgb('gold-hover'),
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
