/** Leaves the app for another site, such as Google. Its own module so tests can replace it. */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
