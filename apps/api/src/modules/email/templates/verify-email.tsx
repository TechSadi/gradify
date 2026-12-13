import { EMAIL_CODE_TTL_MIN } from '@gradify/shared';
import { COLORS, EmailFrame, type RenderedEmail, styles, toHtml } from './layout';

/** Sent on sign-up and on resend. */

export interface VerifyEmailProps {
  appName: string;
  code: string;
}

export type { RenderedEmail } from './layout';

const codeStyle = {
  margin: '0 0 20px',
  padding: '16px 0',
  backgroundColor: COLORS.codeBg,
  borderRadius: 12,
  textAlign: 'center',
  fontSize: 32,
  fontWeight: 800,
  letterSpacing: '0.3em',
  color: COLORS.codeText,
} as const;

const subjectOf = ({ appName, code }: VerifyEmailProps) =>
  `${code} is your ${appName} verification code`;

const expiryLine = `It expires in ${EMAIL_CODE_TTL_MIN} minutes.`;
const ignoreLine = (appName: string) =>
  `If you didn't sign up for ${appName}, you can ignore this email.`;

export function VerifyEmail({ appName, code }: VerifyEmailProps) {
  return (
    <EmailFrame appName={appName} subject={subjectOf({ appName, code })}>
      <h1 style={styles.heading}>Verify your email</h1>
      <p style={styles.text}>Enter this code to finish creating your teacher account:</p>
      <p style={codeStyle}>{code}</p>
      <p style={styles.small}>
        {expiryLine} {ignoreLine(appName)}
      </p>
    </EmailFrame>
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
  return { subject: subjectOf(props), html: toHtml(<VerifyEmail {...props} />), text };
}
