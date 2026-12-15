/** Text files bundled as strings (webpack asset/source, test/support/textTransform.js). */
declare module '*.txt' {
  const text: string;
  export default text;
}
