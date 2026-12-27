import { type ClientIntegrityEventType, INTEGRITY_MERGE_MS } from '@gradify/shared';

/** A cut is a copy that also deletes. */
const BLOCKED = {
  copy: 'copy_blocked',
  cut: 'copy_blocked',
  paste: 'paste_blocked',
  contextmenu: 'context_menu_blocked',
} as const satisfies Record<string, ClientIntegrityEventType>;
export type BlockedType = (typeof BLOCKED)[keyof typeof BLOCKED];

/**
 * Turns off copy, cut, paste and the context menu until the returned function is called. On the
 * document, not the exam's own element: with nothing focused these events start at the body.
 * `onBlocked` hears each one; `isRepeat` is a repeat of the same kind within a second.
 */
export function blockClipboard(
  onBlocked?: (type: BlockedType, at: number, isRepeat: boolean) => void,
): () => void {
  const reported = new Map<BlockedType, number>();
  const block = (event: Event) => {
    event.preventDefault();
    const type = BLOCKED[event.type as keyof typeof BLOCKED];
    const at = Date.now();
    const isRepeat = Math.abs(at - (reported.get(type) ?? -Infinity)) < INTEGRITY_MERGE_MS;
    if (!isRepeat) reported.set(type, at);
    onBlocked?.(type, at, isRepeat);
  };
  const names = Object.keys(BLOCKED);
  for (const name of names) document.addEventListener(name, block);
  return () => {
    for (const name of names) document.removeEventListener(name, block);
  };
}
