export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace']
      },
      colors: {
        studio: {
          bg: '#080A0F',
          panel: '#10141E',
          card: '#151B28',
          border: '#1F293D',
          accent: '#6366F1',
          gold: '#F59E0B',
          onair: '#EF4444',
          live: '#10B981'
        }
      },
      animation: {
        'pulse-slow': 'pulse 2.4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'ticker': 'ticker 18s linear infinite'
      },
      keyframes: {
        ticker: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(100%)' }
        }
      }
    }
  },
  plugins: []
};
