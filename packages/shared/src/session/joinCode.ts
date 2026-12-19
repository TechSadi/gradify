import { JOIN_CODE_LENGTH } from '../constants';

const FORMAT = new RegExp(`^\\d{${JOIN_CODE_LENGTH}}$`);
const ONE_DIGIT = /^(\d)\1*$/;

/** Codes people try first are never given out: 123456, 000000, 111111 and so on. */
export const isAllowedJoinCode = (code: string): boolean =>
  FORMAT.test(code) && !ONE_DIGIT.test(code) && code !== '123456';

/** "482 913" */
export const formatJoinCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;
