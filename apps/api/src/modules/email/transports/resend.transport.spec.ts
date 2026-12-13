import { EmailSendError } from '../email.transport';
import { ResendTransport } from './resend.transport';

const EMAIL = {
  from: 'no-reply@example.com',
  to: 'a.ndiaye@example.edu',
  subject: 'Subject',
  html: '<p>Hi</p>',
  text: 'Hi',
};

function fakeFetch(response: Response | Error) {
  return jest.fn<Promise<Response>, Parameters<typeof fetch>>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
}

describe('ResendTransport', () => {
  it('posts the email to the Resend API with the key', async () => {
    const fetchFn = fakeFetch(new Response('{"id":"1"}', { status: 200 }));

    await new ResendTransport('re_key', fetchFn).send(EMAIL);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer re_key',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      from: EMAIL.from,
      to: [EMAIL.to],
      subject: EMAIL.subject,
      html: EMAIL.html,
      text: EMAIL.text,
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
    [422, false],
  ])('a %i answer fails with retryable=%p', async (status, retryable) => {
    const transport = new ResendTransport('re_key', fakeFetch(new Response('{}', { status })));

    const error = await transport.send(EMAIL).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EmailSendError);
    expect(error).toMatchObject({ retryable });
  });

  it('a network failure is retryable', async () => {
    const transport = new ResendTransport('re_key', fakeFetch(new TypeError('fetch failed')));

    await expect(transport.send(EMAIL)).rejects.toMatchObject({ retryable: true });
  });
});
