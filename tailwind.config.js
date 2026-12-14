/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Space Grotesk"', '"Noto Sans Devanagari"', 'sans-serif'],
        sans: ['"IBM Plex Sans"', '"Noto Sans Devanagari"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      animation: {
        'pulse-ring': 'pulseRing 1.8s cubic-bezier(0.215, 0.61, 0.355, 1) infinite',
        'siren-flash': 'sirenFlash 0.9s ease-in-out infinite',
      },
      keyframes: {
        pulseRing: {
          '0%': { transform: 'scale(0.4)', opacity: '0.9' },
          '80%, 100%': { transform: 'scale(2.4)', opacity: '0' },
        },
        sirenFlash: {
          '0%, 100%': { backgroundColor: 'rgba(153, 27, 27, 0.96)' },
          '50%': { backgroundColor: 'rgba(220, 38, 38, 0.98)' },
        },
      },
    },
  },
  plugins: [],
};
