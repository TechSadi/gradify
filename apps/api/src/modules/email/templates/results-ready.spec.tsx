import { renderResultsReady } from './results-ready';

const LINK = 'http://localhost:3000/sessions/s1/results';
const PROPS = { appName: 'Test App', examTitle: 'Biology — Unit 3', resultsUrl: LINK };

describe('results-ready template', () => {
  it('says the exam has closed, with a button to the results', () => {
    const email = renderResultsReady(PROPS);

    expect(email.subject).toBe('Your results are ready');
    expect(email.html).toMatch(/^<!DOCTYPE html><html lang="en"/);
    expect(email.html).toContain('Your results are ready</h1>');
    expect(email.html).toContain('Test App');
    expect(email.html).toContain(
      'Biology — Unit 3 has closed. Open the results to see the scores and how each question went.',
    );
    expect(email.html).toMatch(new RegExp(`<a href="${LINK}"[^>]*>View results</a>`));
    expect(email.html).toContain(
      `Or paste this link into your browser: <a href="${LINK}">${LINK}</a>`,
    );
  });

  it('always has a plain-text part with the whole message', () => {
    expect(renderResultsReady(PROPS).text).toBe(
      [
        'Your results are ready',
        '',
        'Biology — Unit 3 has closed. Open the results to see the scores and how each question went.',
        '',
        `View results: ${LINK}`,
        '',
        '— Test App',
      ].join('\n'),
    );
  });

  it('escapes the exam title in HTML', () => {
    const { html } = renderResultsReady({ ...PROPS, examTitle: '<b>Exam</b>' });

    expect(html).not.toContain('<b>Exam</b>');
    expect(html).toContain('&lt;b&gt;Exam&lt;/b&gt;');
  });
});
