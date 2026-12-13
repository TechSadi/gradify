import { decideGoogleLink, type LinkCandidate, nameFromGoogle } from './google.linking';

const identity = { sub: 'google-sub-1', email: 'awa@example.edu', name: 'Awa Diop' };

const user = (data: Partial<LinkCandidate> = {}): LinkCandidate => ({
  id: 'user-1',
  deletedAt: null,
  emailVerifiedAt: new Date('2026-01-01'),
  googleSubs: [],
  ...data,
});

describe('decideGoogleLink', () => {
  it('signs in the teacher already linked to this Google account', () => {
    expect(
      decideGoogleLink({ identity, linked: user({ googleSubs: [identity.sub] }), sameEmail: null }),
    ).toEqual({ kind: 'signIn', userId: 'user-1' });
  });

  it('follows the Google account, not the email, once linked', () => {
    // The Google address changed and now matches someone else's account.
    const other = user({ id: 'user-2' });
    expect(
      decideGoogleLink({
        identity,
        linked: user({ googleSubs: [identity.sub] }),
        sameEmail: other,
      }),
    ).toEqual({ kind: 'signIn', userId: 'user-1' });
  });

  it('refuses a linked account that was deleted', () => {
    expect(
      decideGoogleLink({
        identity,
        linked: user({ deletedAt: new Date(), googleSubs: [identity.sub] }),
        sameEmail: null,
      }),
    ).toEqual({ kind: 'refuse', reason: 'deleted' });
  });

  it('links a verified account with the same email and keeps its password', () => {
    expect(decideGoogleLink({ identity, linked: null, sameEmail: user() })).toEqual({
      kind: 'link',
      userId: 'user-1',
      resetPassword: false,
    });
  });

  it('links an unverified account with the same email and drops its password', () => {
    // Whoever chose that password never proved they own the address; Google just did.
    expect(
      decideGoogleLink({ identity, linked: null, sameEmail: user({ emailVerifiedAt: null }) }),
    ).toEqual({ kind: 'link', userId: 'user-1', resetPassword: true });
  });

  it('refuses an account with the same email that was deleted', () => {
    expect(
      decideGoogleLink({ identity, linked: null, sameEmail: user({ deletedAt: new Date() }) }),
    ).toEqual({ kind: 'refuse', reason: 'deleted' });
  });

  it('refuses an account with the same email that is linked to another Google account', () => {
    expect(
      decideGoogleLink({
        identity,
        linked: null,
        sameEmail: user({ googleSubs: ['google-sub-2'] }),
      }),
    ).toEqual({ kind: 'refuse', reason: 'other_google_account' });
  });

  it('creates an account when nothing matches', () => {
    expect(decideGoogleLink({ identity, linked: null, sameEmail: null })).toEqual({
      kind: 'create',
      name: 'Awa Diop',
    });
  });
});

describe('nameFromGoogle', () => {
  const email = 'aminata.ndiaye@example.edu';

  it('uses the Google name, trimmed, with runs of spaces collapsed', () => {
    expect(nameFromGoogle({ email, name: '  Aminata   Ndiaye ' })).toBe('Aminata Ndiaye');
  });

  it('cuts a long name to the longest allowed', () => {
    expect(nameFromGoogle({ email, name: 'A'.repeat(150) })).toBe('A'.repeat(100));
  });

  it.each([
    ['no name', null],
    ['a blank name', '   '],
    ['a one-letter name', 'A'],
  ])('falls back to the start of the email for %s', (_label, name) => {
    expect(nameFromGoogle({ email, name })).toBe('aminata.ndiaye');
  });

  it('falls back to the whole email when its start is one letter', () => {
    expect(nameFromGoogle({ email: 'a@example.edu', name: null })).toBe('a@example.edu');
  });
});
