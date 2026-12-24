// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeExternals = require('webpack-node-externals');

// @gradify/shared ships TypeScript source, so it is bundled into dist/main.js.
// Every other dependency is loaded from node_modules.
module.exports = (options) => ({
  ...options,
  devtool: 'source-map',
  externals: [nodeExternals({ allowlist: ['@gradify/shared'] })],
  module: {
    ...options.module,
    rules: [
      ...(options.module?.rules ?? []),
      // Data files such as the breached-password list are bundled as strings.
      { test: /\.txt$/, type: 'asset/source' },
      // The PDF fonts are bundled as base64 strings (test/support/binaryTransform.js in Jest).
      {
        test: /\.ttf$/,
        type: 'asset/inline',
        generator: { dataUrl: (content) => content.toString('base64') },
      },
    ],
  },
});
