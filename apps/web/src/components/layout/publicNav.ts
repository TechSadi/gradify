/** The public navbar's links. The bar and its menu both read them, so they can't drift. */
export const SECTION_LINKS = [
  { label: 'How it works', href: '/#how' },
  { label: 'Features', href: '/#features' },
  { label: 'FAQ', href: '/#faq' },
] as const;

export const SIGN_UP = { label: 'Teacher sign up', href: '/signup' } as const;
export const SIGN_IN = { label: 'Teacher sign in', href: '/signin' } as const;
