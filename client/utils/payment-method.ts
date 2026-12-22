/**
 * Which payment method a document application should default to.
 *
 * Guests (no account, so no wallet) can only pay by card; signed-in buyers
 * default to their wallet but may still choose card.
 *
 * This is deliberately a pure function: the wizards used to set the default in
 * an effect, which latched "card" onto signed-in buyers because the parent
 * loads the user in its own effect (first paint had no user yet). Deriving it
 * makes the wrong default impossible rather than merely corrected-after-mount.
 */
export function defaultPayByCard(user: { id?: string } | null | undefined): boolean {
  return !user?.id;
}
