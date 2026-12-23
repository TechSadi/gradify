import { renderImportFinished } from './import-finished';

const LINK = 'http://localhost:3000/exams/e1/import/j1';
const READY = {
  appName: 'Test App',
  outcome: 'ready' as const,
  questionCount: 12,
  fileName: 'Biology midterm.pdf',
  examTitle: 'Biology — Unit 3',
  reviewUrl: LINK,
};
const FAILED = { ...READY, outcome: 'failed' as const, questionCount: 0 };

describe('import-finished template', () => {
  it('says the questions are ready, with a button to review them', () => {
    const email = renderImportFinished(READY);

    expect(email.subject).toBe('Your questions are ready to review');
    expect(email.html).toMatch(/^<!DOCTYPE html><html lang="en"/);
    expect(email.html).toContain('Test App');
    expect(email.html).toContain(`href="${LINK}"`);
    expect(email.html).toContain('Review questions');
    expect(email.text).toContain(
      'We found 12 questions in Biology midterm.pdf for Biology — Unit 3. Review them before they go into your exam.',
    );
    expect(email.text).toContain(LINK);
  });

  it('counts one question in the singular', () => {
    expect(renderImportFinished({ ...READY, questionCount: 1 }).text).toContain(
      'We found 1 question in Biology midterm.pdf',
    );
  });

  it('says the import didn’t finish, with a button to open it', () => {
    const email = renderImportFinished(FAILED);

    expect(email.subject).toBe('Your import didn’t finish');
    expect(email.text).toContain(
      'We couldn’t finish reading Biology midterm.pdf for Biology — Unit 3.',
    );
    expect(email.text).not.toContain('We kept');
    expect(email.html).toContain('Open the import');
    expect(email.html).toContain(`href="${LINK}"`);
  });

  it('says how many questions were kept when a failed run found some', () => {
    expect(renderImportFinished({ ...FAILED, questionCount: 4 }).text).toContain(
      'We kept the 4 questions found before it stopped.',
    );
    expect(renderImportFinished({ ...FAILED, questionCount: 1 }).text).toContain(
      'We kept the 1 question found before it stopped.',
    );
  });

  it('always has a plain-text part without markup', () => {
    for (const props of [READY, FAILED]) {
      const { text } = renderImportFinished(props);
      expect(text).not.toMatch(/<[a-z]/i);
      expect(text).toContain('— Test App');
    }
  });

  it('escapes the file name and exam title in HTML', () => {
    const { html } = renderImportFinished({
      ...READY,
      fileName: '<img src=x onerror=alert(1)>.pdf',
      examTitle: '<b>Exam</b>',
    });

    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>Exam</b>');
    expect(html).toContain('&lt;b&gt;Exam&lt;/b&gt;');
  });
});
