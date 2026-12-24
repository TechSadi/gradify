// Jest twin of the webpack `asset/inline` rule for fonts: a .ttf import is its bytes in base64.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('node:fs');

module.exports = {
  process(_source, path) {
    return { code: `module.exports = ${JSON.stringify(readFileSync(path).toString('base64'))};` };
  },
};
