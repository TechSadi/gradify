import type { CSSProperties, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * The frame every email shares. Rendered to static HTML (no client script). Email clients
 * ignore CSS variables and most stylesheets, so the Style C light colours
 * (apps/web/src/styles/tokens.css) are inlined here as values.
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const COLORS = {
  background: '#fbf8f3',
  card: '#ffffff',
  border: '#e8e1d4',
  foreground: '#253041',
  sub: '#4a5568',
  codeBg: '#e6f6fc',
  codeText: '#0b6e99',
  primary: '#2c3648',
  primaryText: '#ffffff',
};

const FONT = "'Plus Jakarta Sans', Inter, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

export const styles = {
  body: { margin: 0, padding: '32px 16px', backgroundColor: COLORS.background, fontFamily: FONT },
  card: {
    maxWidth: 480,
    margin: '0 auto',
    padding: 32,
    backgroundColor: COLORS.card,
    border: `1px solid ${COLORS.border}`,
    borderRadius: 16,
  },
  brand: { margin: '0 0 24px', fontSize: 18, fontWeight: 800, color: COLORS.foreground },
  heading: { margin: '0 0 8px', fontSize: 24, fontWeight: 800, color: COLORS.foreground },
  text: { margin: '0 0 20px', fontSize: 15, lineHeight: '1.55', color: COLORS.sub },
  small: { margin: 0, fontSize: 13, lineHeight: '1.55', color: COLORS.sub },
  button: {
    display: 'inline-block',
    margin: '0 0 20px',
    padding: '13px 24px',
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    fontSize: 15,
    fontWeight: 700,
    color: COLORS.primaryText,
    textDecoration: 'none',
  },
  /** The line that repeats the button's address, for clients that don't show the button. */
  link: {
    margin: 0,
    fontSize: 13,
    lineHeight: '1.55',
    color: COLORS.sub,
    wordBreak: 'break-all',
  },
} satisfies Record<string, CSSProperties>;

interface EmailFrameProps {
  appName: string;
  subject: string;
  children: ReactNode;
}

export function EmailFrame({ appName, subject, children }: EmailFrameProps) {
  return (
    <html lang="en" dir="ltr">
      <head>
        <meta httpEquiv="Content-Type" content="text/html; charset=UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{subject}</title>
      </head>
      <body style={styles.body}>
        <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} border={0}>
          <tbody>
            <tr>
              <td>
                <div style={styles.card}>
                  <p style={styles.brand}>{appName}</p>
                  {children}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}

export const toHtml = (element: ReactNode) =>
  `<!DOCTYPE html>${renderToStaticMarkup(<>{element}</>)}`;
