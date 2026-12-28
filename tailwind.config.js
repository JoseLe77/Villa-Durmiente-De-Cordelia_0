/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./templates/**/*.html', './static/js/**/*.js'],
  theme: {
    extend: {
      colors: {
        header: 'rgb(var(--c-header) / <alpha-value>)',
        footer: 'rgb(var(--c-footer) / <alpha-value>)',
        headertext: 'rgb(var(--c-header-text) / <alpha-value>)',
        footertext: 'rgb(var(--c-footer-text) / <alpha-value>)',
        forest: {
          DEFAULT: 'rgb(var(--c-primary) / <alpha-value>)',
          dark: 'rgb(var(--c-primary-dark) / <alpha-value>)',
          light: 'rgb(var(--c-primary-light) / <alpha-value>)',
        },
        sand: {
          DEFAULT: 'rgb(var(--c-body) / <alpha-value>)',
          light: 'rgb(var(--c-surface) / <alpha-value>)',
          dark: 'rgb(var(--c-body-dark) / <alpha-value>)',
        },
        earth: {
          DEFAULT: 'rgb(var(--c-text) / <alpha-value>)',
          clay: 'rgb(var(--c-accent) / <alpha-value>)',
          taupe: 'rgb(var(--c-accent-light) / <alpha-value>)',
        },
      },
      fontFamily: {
        serif: ['Georgia', 'Cambria', 'serif'],
        sans: ['system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
