export type PasswordCheck = (password: string, userInputs?: string[]) => { score: number };

let loading: Promise<PasswordCheck> | null = null;

/**
 * zxcvbn-ts and its dictionaries are large, so they load on the first keystroke in a new
 * password field, and only on the pages that have one.
 */
export function loadZxcvbn(): Promise<PasswordCheck> {
  loading ??= Promise.all([
    import('@zxcvbn-ts/core'),
    import('@zxcvbn-ts/language-common'),
    import('@zxcvbn-ts/language-en'),
  ]).then(([core, common, en]) => {
    const zxcvbn = new core.ZxcvbnFactory({
      translations: en.translations,
      graphs: common.adjacencyGraphs,
      dictionary: { ...common.dictionary, ...en.dictionary },
    });
    return (password, userInputs) => zxcvbn.check(password, userInputs);
  });
  return loading;
}
