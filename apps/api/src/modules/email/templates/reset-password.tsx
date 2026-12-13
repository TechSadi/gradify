import { PASSWORD_RESET_TTL_MIN } from '@gradify/shared';
import { COLORS, EmailFrame, type RenderedEmail, styles, toHtml } from './layout';

/**
 * Sent by "Forgot password". The token travels in the URL fragment (#token=), so it never
 * reaches a server log when the link is opened.
 */

export interface ResetPasswordProps {
  appName: string;
  /** APP_URL/reset-password#token=… */
  resetUrl: string;
}

const buttonStyle = {
  display: 'inline-block',
  margin: '0 0 20px',
  padding: '13px 24px',
  backgroundColor: COLORS.primary,
  borderRadius: 999,
  fontSize: 15,
  fontWeight: 700,
  color: COLORS.primaryText,
  textDecoration: 'none',
} as const;

const linkStyle = { ...styles.small, margin: '0 0 20px', wordBreak: 'break-all' } as const;

const subjectOf = (appName: string) => `Reset your ${appName} password`;

const intro = 'We got a request to reset your password. Choose a new one with this link:';
const expiryLine = `This link works for ${PASSWORD_RESET_TTL_MIN} minutes and only once.`;
const ignoreLine = "If you didn't ask for this, you can ignore this email.";

export function ResetPassword({ appName, resetUrl }: ResetPasswordProps) {
  return (
    <EmailFrame appName={appName} subject={subjectOf(appName)}>
      <h1 style={styles.heading}>Reset your password</h1>
      <p style={styles.text}>{intro}</p>
      <a href={resetUrl} style={buttonStyle}>
        Set a new password
      </a>
      <p style={linkStyle}>
        Or paste this link into your browser: <a href={resetUrl}>{resetUrl}</a>
      </p>
      <p style={styles.small}>
        {expiryLine} {ignoreLine}
      </p>
    </EmailFrame>
  );
}

export function renderResetPassword(props: ResetPasswordProps): RenderedEmail {
  const text = [
    'Reset your password',
    '',
    intro,
    '',
    props.resetUrl,
    '',
    `${expiryLine} ${ignoreLine}`,
    '',
    `— ${props.appName}`,
  ].join('\n');
  return {
    subject: subjectOf(props.appName),
    html: toHtml(<ResetPassword {...props} />),
    text,
  };
}
