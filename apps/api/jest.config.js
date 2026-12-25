// Packages that ship only ES modules, which Jest's CommonJS runtime can't require.
// Node 22.12+ requires them natively, so only tests compile them.
const ESM_ONLY = [
  'jose',
  // pdfmake's PDF engine (pdfkit) and its font stack.
  'fontkit',
  'unicode-properties',
  'unicode-trie',
  'dfa',
  'brotli',
  'linebreak',
  'png-js',
  '@noble',
  // Test only: pdf.js inside pdf-parse, whose worker is an ES module.
  'pdf-parse',
];

/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/prisma'],
  testMatch: ['**/*.spec.{ts,tsx}'],
  transformIgnorePatterns: [`/node_modules/(?!(\\.pnpm|${ESM_ONLY.join('|')})[/@])`],
  transform: {
    '^.+\\.tsx?$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', tsx: true, decorators: true },
          transform: {
            legacyDecorator: true,
            decoratorMetadata: true,
            react: { runtime: 'automatic' },
          },
          target: 'es2023',
        },
        module: { type: 'commonjs' },
      },
    ],
    '^.+\\.m?js$': [
      '@swc/jest',
      { jsc: { parser: { syntax: 'ecmascript' }, target: 'es2023' }, module: { type: 'commonjs' } },
    ],
    // Same as the webpack asset/source rule.
    '^.+\\.txt$': '<rootDir>/test/support/textTransform.js',
    // Same as the webpack asset/inline rule for fonts.
    '^.+\\.ttf$': '<rootDir>/test/support/binaryTransform.js',
  },
};
