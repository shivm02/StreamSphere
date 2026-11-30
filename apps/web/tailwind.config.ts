import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#0B0C0E',
        slatepanel: '#14161A',
        elevated: '#1C1F26',
        hairline: '#272B33',
        alabaster: '#F4F3EF',
        mutedink: '#9CA3AF',
        cinema: '#E59A3C',
        cinemahover: '#F0AC54',
      },
    },
  },
  plugins: [],
};

export default config;
