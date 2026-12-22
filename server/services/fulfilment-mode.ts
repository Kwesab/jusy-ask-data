/**
 * Automatic vs manual order fulfilment — an admin switch.
 *
 *   auto    paid orders are sent to the provider straight away (autoSendOrder);
 *           admins only handle the ones that fail.
 *   manual  paid orders wait as "pending" for an admin to send (Complete) or
 *           send by hand and Confirm Fulfilled.
 *
 * Stored in platform_settings.auto_send_orders. AUTO_SEND_ORDERS=off in the
 * environment forces manual whatever the setting says (emergency brake).
 *
 * The setting is read fresh for every decision. Caching it meant an order
 * placed in the seconds after an admin switched to Manual could still go
 * straight to the provider — the one thing Manual is supposed to prevent.
 * If the setting cannot be read at all, we fall back to the last known answer
 * and then to Manual: queueing an order for the admin is recoverable, sending
 * it twice is not.
 */
import { query, isDatabaseAvailable } from "../database";

let lastKnown: boolean | null = null;

export const forcedManualByEnv = () => process.env.AUTO_SEND_ORDERS === "off";

export async function isAutoSendEnabled(): Promise<boolean> {
  if (forcedManualByEnv()) return false;
  if (!isDatabaseAvailable()) return lastKnown ?? false;
  try {
    const r = await query(`SELECT auto_send_orders FROM platform_settings ORDER BY id LIMIT 1`);
    // No settings row yet → the default (automatic).
    lastKnown = r.rows[0] ? r.rows[0].auto_send_orders !== false : true;
    return lastKnown;
  } catch {
    // Transient read failure: keep the last answer we actually saw; Manual is
    // the safe default when there is none.
    return lastKnown ?? false;
  }
}

export async function setAutoSendEnabled(auto: boolean): Promise<void> {
  // Make sure there is a row to update: with none, the UPDATE below would
  // touch nothing and the toggle would silently fail to stick.
  const updated = await query(
    `UPDATE platform_settings SET auto_send_orders = $1::BOOLEAN, updated_at = CURRENT_TIMESTAMP
     WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)
     RETURNING id`,
    [auto],
  );
  if (updated.rows.length === 0) {
    await query(`INSERT INTO platform_settings (auto_send_orders) VALUES ($1::BOOLEAN)`, [auto]);
  }
  lastKnown = auto;
}
