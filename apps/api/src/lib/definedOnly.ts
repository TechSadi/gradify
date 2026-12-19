/** Drops keys the client didn't send: Prisma's input types don't take `undefined`. */
export function definedOnly<T extends object>(
  changes: T,
): { [Key in keyof T]?: Exclude<T[Key], undefined> } {
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as {
    [Key in keyof T]?: Exclude<T[Key], undefined>;
  };
}
