const colors = require('tailwindcss/colors')
const plugin = require('tailwindcss/plugin')

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

// Every palette below is a set of CSS variables, so one class works in both
// themes: `text-slate-700` is dark on light, and light on dark.
const LIGHT = {
  slate: SHADES.map((s) => colors.slate[s]),
  primary: ['#eef8f6', '#bdded8', '#99f6e4', '#5eead4', '#2dd4bf', '#14b8a6', '#0d9488', '#0f766e', '#115e59', '#134e4a', '#042f2e'],
}
const DARK = {
  slate: ['#142927', '#193230', '#1f3d3a', '#2c524d', '#7d9790', '#9db3ad', '#b1c4be', '#c8d6d2', '#dbe6e2', '#eef4f1', '#ffffff'],
  primary: ['#2a2717', '#4a3d1d', '#6b5523', '#8f7029', '#c08f36', '#d9a441', '#f2b84b', '#f2b84b', '#f6c871', '#f9d998', '#fdf0d5'],
}
// Status colours: the dark theme reads the same scale from the other end.
for (const name of ['red', 'rose', 'amber', 'emerald', 'sky', 'blue']) {
  LIGHT[name] = SHADES.map((s) => colors[name][s])
  DARK[name] = [...LIGHT[name]].reverse()
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ')
const variables = (palettes) =>
  Object.fromEntries(
    Object.entries(palettes).flatMap(([name, scale]) => scale.map((hex, i) => [`--${name}-${SHADES[i]}`, rgb(hex)])),
  )
const palette = (name) => Object.fromEntries(SHADES.map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]))

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        ...Object.fromEntries(Object.keys(LIGHT).map((name) => [name, palette(name)])),
        canvas: 'var(--canvas)',
        surface: 'var(--surface)',
        hairline: 'var(--hairline)',
        'on-primary': 'var(--on-primary)',
      },
      borderColor: { DEFAULT: 'var(--hairline)' },
      fontFamily: {
        sans: ['var(--font-sans)', '-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: { DEFAULT: '2px', md: '3px', lg: '4px', xl: '8px' },
    },
  },
  plugins: [
    plugin(({ addBase, addVariant }) => {
      addBase({ ':root': variables(LIGHT), '.dark': variables(DARK) })
      // Little height: a phone on its side, or a low window.
      addVariant('flat', '@media (min-width: 600px) and (max-height: 500px), (min-width: 1024px) and (max-height: 680px)')
    }),
  ],
}
