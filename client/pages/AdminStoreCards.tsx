import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import type { StoreCard } from "@shared/api";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { notify } from "@/components/app/notify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getApiUrl } from "@/utils/api-config";
import { compressImageFile } from "@/utils/image-compress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  actionFromHref,
  type CardAction,
  DEFAULT_BUTTON_TEXT,
  describeHref,
  normaliseWebsite,
  SITE_PAGES,
  whatsappHref,
} from "@/utils/store-card-actions";

const authHeaders = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

interface Draft {
  id?: string;
  title: string;
  description: string;
  ctaLabel: string;
  /** What the button does; the link is built from this on save. */
  action: CardAction;
  page: string;
  website: string;
  noAccount: boolean;
  isVisible: boolean;
  /** What the card shows now: an API image path, a new data URL, or none. */
  preview: string | null;
  /** A new data URL to save, null to remove, undefined to keep. */
  image?: string | null;
}

const EMPTY: Draft = {
  title: "",
  description: "",
  ctaLabel: "",
  action: "whatsapp",
  page: "",
  website: "",
  noAccount: true,
  isVisible: true,
  preview: null,
};

const imageSrc = (src: string | null) => (src && !src.startsWith("data:") ? getApiUrl(src) : src);

/**
 * Cards on the store home page that the admin adds: image, title,
 * description and a button. They show after the built-in service cards.
 * Shown on the Store & Services admin page.
 */
export function StoreCardsManager() {
  const confirm = useConfirm();
  const [cards, setCards] = useState<StoreCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(getApiUrl("/admin/store-cards"), { headers: authHeaders() });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error);
      setCards(body.data);
    } catch (error: any) {
      notify.error(error?.message, "Couldn't load the store cards.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const send = async (path: string, method: string, payload?: unknown) => {
    const res = await fetch(getApiUrl(path), {
      method,
      headers: authHeaders(),
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) throw new Error(body?.error || "That didn't save. Try again.");
    return body.data as StoreCard;
  };

  const cardPayload = (c: StoreCard) => ({
    title: c.title,
    description: c.description,
    ctaLabel: c.ctaLabel,
    ctaHref: c.ctaHref,
    noAccount: c.noAccount,
    isVisible: c.isVisible,
    sortOrder: c.sortOrder,
  });

  const pickImage = async (file: File | undefined) => {
    if (!file || !draft) return;
    try {
      const dataUrl = await compressImageFile(file, { maxDimension: 1200, maxDataUrlLength: 900_000 });
      setDraft({ ...draft, preview: dataUrl, image: dataUrl });
    } catch (error: any) {
      notify.error(error?.message, "Couldn't use that image.");
    }
  };

  /** The button's link, built from the admin's choice. */
  const hrefFor = (d: Draft) =>
    d.action === "whatsapp" ? whatsappHref(d.title) : d.action === "page" ? d.page : normaliseWebsite(d.website);

  const save = async () => {
    if (!draft) return;
    if (draft.action === "page" && !draft.page) {
      notify.error("Choose which page the button opens.");
      return;
    }
    if (draft.action === "website" && !draft.website.trim()) {
      notify.error("Paste the website address.");
      return;
    }
    setSaving(true);
    try {
      const existing = cards.find((c) => c.id === draft.id);
      const payload = {
        title: draft.title,
        description: draft.description,
        ctaLabel: draft.ctaLabel.trim() || DEFAULT_BUTTON_TEXT[draft.action],
        ctaHref: hrefFor(draft),
        noAccount: draft.noAccount,
        isVisible: draft.isVisible,
        ...(existing ? { sortOrder: existing.sortOrder } : {}),
        ...(draft.image !== undefined ? { image: draft.image } : {}),
      };
      const saved = draft.id
        ? await send(`/admin/store-cards/${draft.id}`, "PUT", payload)
        : await send("/admin/store-cards", "POST", payload);
      setCards((list) => (draft.id ? list.map((c) => (c.id === saved.id ? saved : c)) : [...list, saved]));
      setDraft(null);
      notify.success(draft.id ? "Card saved. The store shows it now." : "Card added to the store.");
    } catch (error: any) {
      notify.error(error?.message, "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const toggleVisible = async (card: StoreCard) => {
    setBusyId(card.id);
    try {
      const saved = await send(`/admin/store-cards/${card.id}`, "PUT", { ...cardPayload(card), isVisible: !card.isVisible });
      setCards((list) => list.map((c) => (c.id === saved.id ? saved : c)));
    } catch (error: any) {
      notify.error(error?.message, "That didn't save. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  /** Swap a card with its neighbour, then save both positions. */
  const move = async (index: number, step: -1 | 1) => {
    const other = index + step;
    if (other < 0 || other >= cards.length) return;
    const a = { ...cards[index], sortOrder: other };
    const b = { ...cards[other], sortOrder: index };
    setBusyId(a.id);
    try {
      const renumbered = cards.map((c, i) => ({ ...c, sortOrder: i }));
      renumbered[index] = a;
      renumbered[other] = b;
      // Save every position so the order is clean even if earlier numbers clashed.
      const saved = await Promise.all(renumbered.map((c) => send(`/admin/store-cards/${c.id}`, "PUT", cardPayload(c))));
      setCards(saved.sort((x, y) => x.sortOrder - y.sortOrder));
    } catch (error: any) {
      notify.error(error?.message, "Couldn't move the card. Try again.");
      void load();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (card: StoreCard) => {
    const ok = await confirm({
      title: `Remove "${card.title}"?`,
      description: "It disappears from the store. This can't be undone. To take it down for now, hide it instead.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setBusyId(card.id);
    try {
      const res = await fetch(getApiUrl(`/admin/store-cards/${card.id}`), { method: "DELETE", headers: authHeaders() });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error);
      setCards((list) => list.filter((c) => c.id !== card.id));
      notify.success("Card removed from the store.");
    } catch (error: any) {
      notify.error(error?.message, "Couldn't remove the card.");
    } finally {
      setBusyId(null);
    }
  };

  return (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-neutral-500">
              Cards show on the store home page, after the built-in services. Each has an image, a
              description and a button.
            </p>
            {!draft && (
              <Button className="h-11 shrink-0" onClick={() => setDraft({ ...EMPTY })}>
                <Plus className="mr-2 h-4 w-4" />
                Add a card
              </Button>
            )}
          </div>
          {draft && (
            <section className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-neutral-900">{draft.id ? "Change card" : "New card"}</h2>
                <Button variant="ghost" size="sm" onClick={() => setDraft(null)} aria-label="Close">
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="mt-4 grid gap-5 lg:grid-cols-[1fr_280px]">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="card-title">Title</Label>
                    <Input id="card-title" value={draft.title} maxLength={80} placeholder="e.g. SIM registration"
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="card-description">Description</Label>
                    <Textarea id="card-description" value={draft.description} maxLength={600} rows={4}
                      placeholder="What it is and how it works, in a sentence or two."
                      onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label>Button action</Label>
                    <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Button action">
                      {([
                        ["whatsapp", "Chat with you on WhatsApp"],
                        ["page", "Open a page on this site"],
                        ["website", "Open another website"],
                      ] as [CardAction, string][]).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={draft.action === value}
                          onClick={() => setDraft({ ...draft, action: value })}
                          className={
                            draft.action === value
                              ? "min-h-[44px] rounded-xl border-2 border-neutral-900 bg-white px-3 text-sm font-semibold text-neutral-900"
                              : "min-h-[44px] rounded-xl border-2 border-neutral-200 bg-white px-3 text-sm font-medium text-neutral-600 hover:border-neutral-400"
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {draft.action === "whatsapp" && (
                      <p className="text-xs text-neutral-500">
                        The chat opens with the message "Hello, I am interested in {draft.title.trim() || "…"}."
                      </p>
                    )}
                    {draft.action === "page" && (
                      <Select value={draft.page} onValueChange={(page) => setDraft({ ...draft, page })}>
                        <SelectTrigger className="h-11" aria-label="Which page">
                          <SelectValue placeholder="Choose a page" />
                        </SelectTrigger>
                        <SelectContent>
                          {SITE_PAGES.map((p) => (
                            <SelectItem key={p.path} value={p.path}>{p.label}</SelectItem>
                          ))}
                          {draft.page && !SITE_PAGES.some((p) => p.path === draft.page) && (
                            <SelectItem value={draft.page}>{draft.page}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    )}
                    {draft.action === "website" && (
                      <Input value={draft.website} maxLength={500} placeholder="e.g. www.ghanapost.com.gh" aria-label="Website address"
                        onChange={(e) => setDraft({ ...draft, website: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="card-cta">Button text</Label>
                    <Input id="card-cta" value={draft.ctaLabel} maxLength={60} placeholder={DEFAULT_BUTTON_TEXT[draft.action]}
                      onChange={(e) => setDraft({ ...draft, ctaLabel: e.target.value })} />
                    <p className="text-xs text-neutral-500">Leave empty to use "{DEFAULT_BUTTON_TEXT[draft.action]}".</p>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
                    <label className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                      <Switch checked={draft.noAccount} onCheckedChange={(v) => setDraft({ ...draft, noAccount: v })} />
                      Show "No account needed"
                    </label>
                    <label className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                      <Switch checked={draft.isVisible} onCheckedChange={(v) => setDraft({ ...draft, isVisible: v })} />
                      Show on the store
                    </label>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Image</Label>
                  <div className="relative aspect-square overflow-hidden rounded-xl border border-dashed border-neutral-300 bg-neutral-50">
                    {draft.preview ? (
                      <img src={imageSrc(draft.preview) ?? undefined} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-neutral-500">
                        <ImagePlus className="h-6 w-6" />
                        Square pictures look best
                      </div>
                    )}
                  </div>
                  <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                    onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ""; }} />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" className="h-10 flex-1" onClick={() => fileInput.current?.click()}>
                      {draft.preview ? "Change image" : "Choose image"}
                    </Button>
                    {draft.preview && (
                      <Button type="button" variant="ghost" className="h-10" onClick={() => setDraft({ ...draft, preview: null, image: null })}>
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex gap-2">
                <Button className="h-11 flex-1 sm:flex-none sm:px-8" disabled={saving} onClick={() => void save()}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {draft.id ? "Save card" : "Add card"}
                </Button>
                <Button variant="outline" className="h-11" disabled={saving} onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </section>
          )}

          {loading ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
            </div>
          ) : cards.length === 0 ? (
            !draft && (
              <p className="rounded-2xl border border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500">
                No cards yet. Add one to show it on the store.
              </p>
            )
          ) : (
            <ul className="space-y-3">
              {cards.map((card, index) => (
                <li key={card.id} className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-3 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-neutral-100">
                      {card.imagePath && <img src={imageSrc(card.imagePath) ?? undefined} alt="" className="h-full w-full object-cover" />}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-neutral-900">
                        {card.title}
                        {!card.isVisible && <span className="ml-2 rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-600">Hidden</span>}
                      </p>
                      <p className="truncate text-sm text-neutral-500">{card.description}</p>
                      <p className="truncate text-xs text-neutral-400">"{card.ctaLabel}" · {describeHref(card.ctaHref)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="outline" size="sm" className="h-9" disabled={busyId !== null || index === 0} onClick={() => void move(index, -1)} aria-label="Move up">
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button variant="outline" size="sm" className="h-9" disabled={busyId !== null || index === cards.length - 1} onClick={() => void move(index, 1)} aria-label="Move down">
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button variant="outline" size="sm" className="h-9" disabled={busyId !== null} onClick={() => void toggleVisible(card)}>
                      {card.isVisible ? <EyeOff className="mr-1.5 h-4 w-4" /> : <Eye className="mr-1.5 h-4 w-4" />}
                      {card.isVisible ? "Hide" : "Show"}
                    </Button>
                    <Button variant="outline" size="sm" className="h-9" disabled={busyId !== null}
                      onClick={() => setDraft({ id: card.id, title: card.title, description: card.description, ctaLabel: card.ctaLabel, ...actionFromHref(card.ctaHref), noAccount: card.noAccount, isVisible: card.isVisible, preview: card.imagePath })}>
                      <Pencil className="mr-1.5 h-4 w-4" />
                      Change
                    </Button>
                    <Button variant="outline" size="sm" className="h-9 text-red-700" disabled={busyId !== null} onClick={() => void remove(card)} aria-label={`Remove ${card.title}`}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
  );
}
