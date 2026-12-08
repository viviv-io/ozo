/** The route to go back to after a reload, or null to stay. A reload keeps the address, so the saved route is only needed when the
 *  page came up at the bare root; it must never overwrite a place the person has already moved to (the saved route is from before
 *  the reload, so on a busy Mac it could drag them back, e.g. from Sites to the Command center). */
export const routeAfterReload = (current: string, saved: string | undefined): string | null =>
  saved && (current === '' || current === '#' || current === '#/') && saved !== current ? saved : null;
