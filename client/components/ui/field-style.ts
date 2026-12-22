import * as React from "react";

/**
 * Fields inside a modal use the same look as the store passport form:
 * grey border, light grey fill, 48px tall, dark ring on focus. The theme's
 * default input colour is a pale yellow that almost disappears on the cream
 * modal background.
 *
 * DialogContent / AlertDialogContent set this to true; Input, Textarea and
 * SelectTrigger read it. A className passed to a field still wins.
 */
export const InModalContext = React.createContext(false);

const MODAL_BASE =
  "w-full rounded-xl border border-neutral-400 bg-neutral-100 text-base text-neutral-900 shadow-none transition-colors placeholder:text-neutral-500 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-neutral-900 focus:ring-offset-0 focus-visible:bg-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50";

export const MODAL_INPUT = `flex h-12 px-4 py-2 ${MODAL_BASE} file:border-0 file:bg-transparent file:text-sm file:font-medium`;
export const MODAL_TEXTAREA = `flex min-h-[96px] px-4 py-3 ${MODAL_BASE}`;
export const MODAL_SELECT_TRIGGER = `flex h-12 items-center justify-between px-4 py-2 ${MODAL_BASE} [&>span]:line-clamp-1`;
