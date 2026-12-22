import { Router, RequestHandler } from "express";
import type { StoreCard } from "@shared/api";
import { query, isDatabaseAvailable } from "../database";
import { ensureTable } from "../utils/ensure-table";

/**
 * Store cards the admin adds to the store home page: an image, a title, a
 * description and a button. They show after the built-in service cards.
 *
 *   GET    /api/store/cards               public, visible cards in order
 *   GET    /api/store/cards/:id/image     public, the card image (cached)
 *   GET    /api/admin/store-cards         admin, every card
 *   POST   /api/admin/store-cards         admin, add a card
 *   PUT    /api/admin/store-cards/:id     admin, change a card
 *   DELETE /api/admin/store-cards/:id     admin, remove a card
 */

const STORE_CARDS_DDL = [
  `CREATE TABLE IF NOT EXISTS store_cards (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(80) NOT NULL,
    description TEXT NOT NULL,
    image_data TEXT,
    cta_label VARCHAR(60) NOT NULL,
    cta_href VARCHAR(500) NOT NULL,
    no_account BOOLEAN NOT NULL DEFAULT true,
    is_visible BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
  )`,
];

const ready = () => ensureTable("store_cards", STORE_CARDS_DDL);

const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
/** ~1.5 MB of image once decoded. The admin page compresses well below this. */
const MAX_IMAGE_LENGTH = 2_000_000;

export interface StoreCardInput {
  title: string;
  description: string;
  ctaLabel: string;
  ctaHref: string;
  noAccount: boolean;
  isVisible: boolean;
  sortOrder: number;
  /** A data URL to set, null to remove, undefined to keep the current one. */
  image?: string | null;
}

/**
 * Check what the admin sent. Links must be a site page ("/store/afa") or a
 * full http(s) address, so a card can never run script.
 */
export function parseStoreCardInput(body: any): { card: StoreCardInput | null; problem: string | null } {
  const text = (v: unknown) => String(v ?? "").trim();
  const title = text(body?.title);
  const description = text(body?.description);
  const ctaLabel = text(body?.ctaLabel);
  const ctaHref = text(body?.ctaHref);

  if (!title) return { card: null, problem: "Add a title." };
  if (title.length > 80) return { card: null, problem: "Keep the title under 80 characters." };
  if (!description) return { card: null, problem: "Add a description." };
  if (description.length > 600) return { card: null, problem: "Keep the description under 600 characters." };
  if (!ctaLabel) return { card: null, problem: "Add the button text." };
  if (ctaLabel.length > 60) return { card: null, problem: "Keep the button text under 60 characters." };
  if (!ctaHref) return { card: null, problem: "Choose what the button does." };
  const isPage = ctaHref.startsWith("/") && !ctaHref.startsWith("//");
  const isWeb = /^https?:\/\/[^\s]+$/i.test(ctaHref);
  if (!(isPage || isWeb) || ctaHref.length > 500) {
    return { card: null, problem: "That website address doesn't look right. It should look like www.example.com." };
  }

  let image: string | null | undefined;
  if (body?.image === null) image = null;
  else if (body?.image !== undefined) {
    image = text(body.image);
    if (!IMAGE_DATA_URL.test(image)) return { card: null, problem: "The image must be a PNG, JPG or WEBP picture." };
    if (image.length > MAX_IMAGE_LENGTH) return { card: null, problem: "That image is too large. Choose a smaller picture." };
  }

  const sortOrder = Math.round(Number(body?.sortOrder));
  return {
    card: {
      title,
      description,
      ctaLabel,
      ctaHref,
      noAccount: body?.noAccount !== false,
      isVisible: body?.isVisible !== false,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
      image,
    },
    problem: null,
  };
}

const COLUMNS = `id, title, description, cta_label, cta_href, no_account, is_visible, sort_order,
  (image_data IS NOT NULL) AS has_image, updated_at`;

function toCard(row: any): StoreCard {
  const version = new Date(row.updated_at).getTime();
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    ctaLabel: row.cta_label,
    ctaHref: row.cta_href,
    noAccount: row.no_account,
    isVisible: row.is_visible,
    sortOrder: row.sort_order,
    imagePath: row.has_image ? `/store/cards/${row.id}/image?v=${version}` : null,
  };
}

const UUID = /^[0-9a-f-]{36}$/i;

export const listPublicStoreCards: RequestHandler = async (_req, res) => {
  if (!isDatabaseAvailable()) return res.json({ success: true, data: [] });
  try {
    await ready();
    const r = await query(
      `SELECT ${COLUMNS} FROM store_cards WHERE is_visible = true ORDER BY sort_order, created_at`,
    );
    res.set("Cache-Control", "public, max-age=60");
    res.json({ success: true, data: r.rows.map(toCard) });
  } catch (error: any) {
    console.error("❌ Store cards failed to load:", error?.message || error);
    res.json({ success: true, data: [] });
  }
};

export const getStoreCardImage: RequestHandler = async (req, res) => {
  const { id } = req.params;
  if (!UUID.test(id) || !isDatabaseAvailable()) return res.status(404).end();
  try {
    await ready();
    const r = await query(`SELECT image_data FROM store_cards WHERE id = $1`, [id]);
    const match = String(r.rows[0]?.image_data || "").match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (!match) return res.status(404).end();
    res.set("Content-Type", match[1]);
    // The URL carries ?v=updated_at, so a changed image gets a new URL.
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.send(Buffer.from(match[2], "base64"));
  } catch {
    res.status(404).end();
  }
};

export const adminStoreCardsRouter = Router();

adminStoreCardsRouter.get("/", async (_req, res) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database is not available" });
  try {
    await ready();
    const r = await query(`SELECT ${COLUMNS} FROM store_cards ORDER BY sort_order, created_at`);
    res.json({ success: true, data: r.rows.map(toCard) });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message || "Could not load the store cards." });
  }
});

adminStoreCardsRouter.post("/", async (req, res) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database is not available" });
  const { card, problem } = parseStoreCardInput(req.body);
  if (!card) return res.status(400).json({ success: false, error: problem });
  try {
    await ready();
    const r = await query(
      `INSERT INTO store_cards (title, description, cta_label, cta_href, no_account, is_visible, sort_order, image_data)
       VALUES ($1, $2, $3, $4, $5, $6,
               COALESCE($7, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM store_cards)), $8)
       RETURNING ${COLUMNS}`,
      [card.title, card.description, card.ctaLabel, card.ctaHref, card.noAccount, card.isVisible,
        req.body?.sortOrder === undefined ? null : card.sortOrder, card.image ?? null],
    );
    res.status(201).json({ success: true, data: toCard(r.rows[0]) });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message || "Could not add the card." });
  }
});

adminStoreCardsRouter.put("/:id", async (req, res) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database is not available" });
  if (!UUID.test(req.params.id)) return res.status(404).json({ success: false, error: "Card not found" });
  const { card, problem } = parseStoreCardInput(req.body);
  if (!card) return res.status(400).json({ success: false, error: problem });
  try {
    await ready();
    const r = await query(
      `UPDATE store_cards
       SET title = $2, description = $3, cta_label = $4, cta_href = $5, no_account = $6,
           is_visible = $7, sort_order = $8,
           image_data = CASE WHEN $9::BOOLEAN THEN $10 ELSE image_data END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING ${COLUMNS}`,
      [req.params.id, card.title, card.description, card.ctaLabel, card.ctaHref, card.noAccount,
        card.isVisible, card.sortOrder, card.image !== undefined, card.image ?? null],
    );
    if (!r.rows[0]) return res.status(404).json({ success: false, error: "Card not found" });
    res.json({ success: true, data: toCard(r.rows[0]) });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message || "Could not save the card." });
  }
});

adminStoreCardsRouter.delete("/:id", async (req, res) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database is not available" });
  if (!UUID.test(req.params.id)) return res.status(404).json({ success: false, error: "Card not found" });
  try {
    await ready();
    const r = await query(`DELETE FROM store_cards WHERE id = $1`, [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ success: false, error: "Card not found" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message || "Could not remove the card." });
  }
});
