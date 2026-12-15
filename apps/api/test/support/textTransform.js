// Jest twin of the webpack `asset/source` rule: a .txt import is its text.
module.exports = {
  process(source) {
    return { code: `module.exports = ${JSON.stringify(source)};` };
  },
};
