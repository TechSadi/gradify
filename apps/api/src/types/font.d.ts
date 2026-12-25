/** Fonts bundled as base64 strings (webpack asset/inline, test/support/binaryTransform.js). */
declare module '*.ttf' {
  const base64: string;
  export default base64;
}
