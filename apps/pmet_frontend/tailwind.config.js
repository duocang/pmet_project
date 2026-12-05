const colors = require('tailwindcss/colors')
const plugin = require('tailwindcss/plugin')

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

// Every palette below is a set of CSS variables, so one class works in both
// themes: `text-slate-700` is dark on light, and light on dark.
const LIGHT = {
  slate: SHADES.map((s) => colors.slate[s]),
  // Cobalt.
  primary: ['#eef2ff', '#dbe3ff', '#bccbff', '#8fa8ff', '#5f80ff', '#4169ff', '#2f5bff', '#2448e0', '#1d3ab3', '#1a318c', '#111d52'],
}
const DARK = {
  // Ink greys, from the darkest surface to white.
  slate: ['#151b23', '#1b232d', '#262f3a', '#30363d', '#6e7681', '#8b949e', '#a3acb6', '#c9d1d9', '#dde3ea', '#e6edf3', '#ffffff'],
  // Mint.
  primary: ['#0f2a24', '#133b32', '#1a5446', '#237060', '#3fa58b', '#5cc7a9', '#6fd6b8', '#7ee0c3', '#a3ebd6', '#c8f4e7', '#ecfcf7'],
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
