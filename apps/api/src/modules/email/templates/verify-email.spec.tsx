import { renderVerifyEmail } from './verify-email';

describe('verify-email template', () => {
  it('puts the code in the subject, the HTML and the plain text', () => {
    const email = renderVerifyEmail({ appName: 'Test App', code: '042917' });

    expect(email.subject).toBe('042917 is your Test App verification code');
    expect(email.html).toContain('042917');
    expect(email.html).toMatch(/^<!DOCTYPE html><html lang="en"/);
    expect(email.text).toContain('042917');
  });

  it('always has a plain-text part with the whole message', () => {
    const { text } = renderVerifyEmail({ appName: 'Test App', code: '042917' });

    expect(text).toContain('Verify your email');
    expect(text).toContain('Enter this code to finish creating your teacher account:');
    expect(text).toContain('It expires in 15 minutes.');
    expect(text).toContain("If you didn't sign up for Test App, you can ignore this email.");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('escapes the app name in HTML', () => {
    const { html } = renderVerifyEmail({ appName: '<b>App</b>', code: '000001' });

    expect(html).not.toContain('<b>App</b>');
    expect(html).toContain('&lt;b&gt;App&lt;/b&gt;');
  });
});
