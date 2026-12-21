import type { Config } from 'tailwindcss';

// Maps the CSS variables in src/styles/tokens.css to Tailwind names
// (docs/design/DESIGN-NOTES.md sections 3.4 and 5).
export default {
  content: [],
  theme: {
    // Replaces Tailwind's palette, so only Style C colours exist.
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      inherit: 'inherit',
      background: 'var(--background)',
      card: 'var(--card)',
      surface: 'var(--surface)',
      band: 'var(--band)',
      border: 'var(--border)',
      outline: 'var(--outline)',
      input: { DEFAULT: 'var(--input)', border: 'var(--input-border)' },
      ring: 'var(--ring)',
      track: 'var(--track)',
      segment: { active: 'var(--segment-active)' },
      // Nested: `text-option` is a font size.
      option: { ground: 'var(--option-ground)' },
      navbar: {
        DEFAULT: 'var(--navbar)',
        foreground: 'var(--navbar-foreground)',
        sub: 'var(--navbar-sub)',
        muted: 'var(--navbar-muted)',
        border: 'var(--navbar-border)',
        outline: 'var(--navbar-outline)',
      },
      accent: { 'on-navy': 'var(--accent-on-navy)' },
      overlay: 'var(--overlay)',
      foreground: { DEFAULT: 'var(--foreground)', sub: 'var(--foreground-sub)' },
      muted: { foreground: 'var(--muted-foreground)' },
      primary: { DEFAULT: 'var(--primary)', foreground: 'var(--primary-foreground)' },
      sky: {
        DEFAULT: 'var(--sky)',
        strong: 'var(--sky-strong)',
        soft: { DEFAULT: 'var(--sky-soft)', border: 'var(--sky-soft-border)' },
        text: 'var(--sky-text)',
      },
      amber: { DEFAULT: 'var(--amber)', soft: 'var(--amber-soft)', text: 'var(--amber-text)' },
      success: {
        DEFAULT: 'var(--success)',
        soft: 'var(--success-soft)',
        text: 'var(--success-text)',
        border: 'var(--success-border)',
      },
      warning: {
        DEFAULT: 'var(--warning)',
        soft: 'var(--warning-soft)',
        text: 'var(--warning-text)',
        border: 'var(--warning-border)',
      },
      danger: {
        DEFAULT: 'var(--danger)',
        solid: 'var(--danger-solid)',
        'solid-hover': 'var(--danger-solid-hover)',
        soft: 'var(--danger-soft)',
        text: 'var(--danger-text)',
      },
      info: { soft: 'var(--info-soft)', text: 'var(--info-text)' },
      neutral: { soft: 'var(--neutral-soft)' },
      draft: { dot: 'var(--draft-dot)' },
      scheduled: { dot: 'var(--scheduled-dot)' },
      live: { dot: 'var(--live-dot)' },
      closed: { dot: 'var(--closed-dot)' },
      sidebar: {
        DEFAULT: 'var(--sidebar)',
        foreground: 'var(--sidebar-foreground)',
        muted: 'var(--sidebar-muted)',
        active: {
          DEFAULT: 'var(--sidebar-active)',
          foreground: 'var(--sidebar-active-foreground)',
        },
        card: 'var(--sidebar-card)',
        border: 'var(--sidebar-border)',
        sub: 'var(--sidebar-sub)',
        track: 'var(--sidebar-track)',
      },
    },
    extend: {
      borderRadius: {
        card: 'var(--radius-card)',
        option: 'var(--radius-option)',
        input: 'var(--radius-input)',
        panel: 'var(--radius-panel)',
        segment: 'var(--radius-segment)',
      },
      boxShadow: {
        segment: 'var(--shadow-segment)',
        popover: 'var(--shadow-popover)',
      },
      maxWidth: {
        // Public pages: 1240 px of content plus 32 px of padding on each side.
        public: '1304px',
      },
      fontFamily: {
        sans: ['var(--font-jakarta)', 'Inter', 'system-ui', 'sans-serif'],
      },
      // One name per role in section 5. A new name also goes in src/lib/utils.ts.
      fontSize: {
        'page-title': ['32px', { lineHeight: '1.2', letterSpacing: '-0.03em', fontWeight: '700' }],
        'page-title-sm': [
          '24px',
          { lineHeight: '1.2', letterSpacing: '-0.03em', fontWeight: '700' },
        ],
        question: ['28px', { lineHeight: '1.3', letterSpacing: '-0.02em', fontWeight: '700' }],
        'question-sm': ['21px', { lineHeight: '1.3', letterSpacing: '-0.02em', fontWeight: '700' }],
        section: ['20px', { lineHeight: '1.3', letterSpacing: '-0.02em', fontWeight: '700' }],
        'card-title': ['16px', { lineHeight: '1.4', fontWeight: '700' }],
        option: ['18px', { lineHeight: '1.4', fontWeight: '500' }],
        body: ['14px', { lineHeight: '1.5', fontWeight: '500' }],
        label: ['12px', { lineHeight: '1.4', letterSpacing: '0.08em', fontWeight: '700' }],
        meta: ['12px', { lineHeight: '1.5', fontWeight: '500' }],
        'join-code': ['48px', { lineHeight: '1.1', letterSpacing: '0.02em', fontWeight: '800' }],
      },
    },
  },
} satisfies Config;
