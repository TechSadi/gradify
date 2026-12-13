import { EMAIL_CODE_TTL_MIN } from '@gradify/shared';
import type { CSSProperties } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * Sent on sign-up and on resend. A React component rendered to static HTML (no client
 * script). Email clients ignore CSS variables and most stylesheets, so
 * the Style C light colours (apps/web/src/styles/tokens.css) are inlined here as values.
 */

export interface VerifyEmailProps {
  appName: string;
  code: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const COLORS = {
  background: '#fbf8f3',
  card: '#ffffff',
  border: '#e8e1d4',
  foreground: '#253041',
  sub: '#4a5568',
  codeBg: '#e6f6fc',
  codeText: '#0b6e99',
};

const FONT = "'Plus Jakarta Sans', Inter, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

const styles = {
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
  code: {
    margin: '0 0 20px',
    padding: '16px 0',
    backgroundColor: COLORS.codeBg,
    borderRadius: 12,
    textAlign: 'center',
    fontSize: 32,
    fontWeight: 800,
    letterSpacing: '0.3em',
    color: COLORS.codeText,
  },
  small: { margin: 0, fontSize: 13, lineHeight: '1.55', color: COLORS.sub },
} satisfies Record<string, CSSProperties>;

const subjectOf = ({ appName, code }: VerifyEmailProps) =>
  `${code} is your ${appName} verification code`;

const expiryLine = `It expires in ${EMAIL_CODE_TTL_MIN} minutes.`;
const ignoreLine = (appName: string) =>
  `If you didn't sign up for ${appName}, you can ignore this email.`;

export function VerifyEmail({ appName, code }: VerifyEmailProps) {
  return (
    <html lang="en" dir="ltr">
      <head>
        <meta httpEquiv="Content-Type" content="text/html; charset=UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{subjectOf({ appName, code })}</title>
      </head>
      <body style={styles.body}>
        <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} border={0}>
          <tbody>
            <tr>
              <td>
                <div style={styles.card}>
                  <p style={styles.brand}>{appName}</p>
                  <h1 style={styles.heading}>Verify your email</h1>
                  <p style={styles.text}>
                    Enter this code to finish creating your teacher account:
                  </p>
                  <p style={styles.code}>{code}</p>
                  <p style={styles.small}>
                    {expiryLine} {ignoreLine(appName)}
                  </p>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}

export function renderVerifyEmail(props: VerifyEmailProps): RenderedEmail {
  const text = [
    'Verify your email',
    '',
    'Enter this code to finish creating your teacher account:',
    '',
    props.code,
    '',
    `${expiryLine} ${ignoreLine(props.appName)}`,
    '',
    `— ${props.appName}`,
  ].join('\n');
  const html = `<!DOCTYPE html>${renderToStaticMarkup(<VerifyEmail {...props} />)}`;
  return { subject: subjectOf(props), html, text };
}
