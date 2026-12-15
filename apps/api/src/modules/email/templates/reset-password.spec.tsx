import { renderResetPassword } from './reset-password';

const PROPS = {
  appName: 'Test App',
  resetUrl: 'http://localhost:3000/reset-password#token=abc_DEF-123',
};

describe('reset-password template', () => {
  it('names the app in the subject and links to the reset page in both parts', () => {
    const email = renderResetPassword(PROPS);

    expect(email.subject).toBe('Reset your Test App password');
    expect(email.html).toMatch(/^<!DOCTYPE html><html lang="en"/);
    expect(email.html).toContain('href="http://localhost:3000/reset-password#token=abc_DEF-123"');
    expect(email.text).toContain('http://localhost:3000/reset-password#token=abc_DEF-123');
  });

  it('always has a plain-text part with the whole message', () => {
    const { text } = renderResetPassword(PROPS);

    expect(text).toContain('Reset your password');
    expect(text).toContain('This link works for 30 minutes and only once.');
    expect(text).toContain("If you didn't ask for this, you can ignore this email.");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('escapes the app name in HTML', () => {
    const { html } = renderResetPassword({ ...PROPS, appName: '<b>App</b>' });

    expect(html).not.toContain('<b>App</b>');
    expect(html).toContain('&lt;b&gt;App&lt;/b&gt;');
  });
});
