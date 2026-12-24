import { useState, useEffect, useCallback } from "react";
import { formatMoney, formatDateTime } from "@/lib/format";
import { useConfirm } from "@/components/app/ConfirmDialog";
import AdminLayout from "@/components/AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { GraduationCap, Plus, Trash2, RefreshCw, Upload, Search, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";

interface CheckerProduct {
  type: string;
  name: string;
  price: number;
  isActive: boolean;
  stock: number;
  sold: number;
  revenue: number;
}

interface CheckerPin {
  id: string;
  type: string;
  serial: string;
  pin: string;
  status: string;
  price_sold: number | null;
  sold_at: string | null;
  created_at: string;
  sold_to_phone?: string | null;
}

interface BulkOffer {
  id: string;
  type: string;
  minQuantity: number;
  unitPrice: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export default function AdminCheckers() {
  const confirm = useConfirm();
  const [products, setProducts] = useState<CheckerProduct[]>([]);
  const [pins, setPins] = useState<CheckerPin[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterType, setFilterType] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [search, setSearch] = useState("");

  // Price form
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [savingPrice, setSavingPrice] = useState<string | null>(null);

  // Single add form
  const [singleType, setSingleType] = useState("WASSCE");
  const [singleSerial, setSingleSerial] = useState("");
  const [singlePin, setSinglePin] = useState("");
  const [addingSingle, setAddingSingle] = useState(false);

  // Bulk form
  const [bulkType, setBulkType] = useState("WASSCE");
  const [bulkText, setBulkText] = useState("");
  const [uploading, setUploading] = useState(false);

  // Bulk pricing tiers
  const [bulkOffers, setBulkOffers] = useState<BulkOffer[]>([]);
  const [offerType, setOfferType] = useState("WASSCE");
  const [offerQty, setOfferQty] = useState("");
  const [offerPrice, setOfferPrice] = useState("");
  const [savingOffer, setSavingOffer] = useState(false);

  const authHeaders = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("token")}`,
  });

  const loadProducts = useCallback(async () => {
    const res = await fetch(getApiUrl("/checkers/admin/products"), { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      setProducts(data.data);
      const edits: Record<string, string> = {};
      data.data.forEach((p: CheckerProduct) => { edits[p.type] = String(p.price); });
      setPriceEdits(edits);
    }
  }, []);

  const loadPins = useCallback(async () => {
    const params = new URLSearchParams({ type: filterType, status: filterStatus, limit: "200", search });
    const res = await fetch(getApiUrl(`/checkers/admin/pins?${params.toString()}`), { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) setPins(data.data);
  }, [filterType, filterStatus, search]);

  const loadSales = useCallback(async () => {
    const res = await fetch(getApiUrl("/checkers/admin/sales?limit=100"), { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) setSales(data.data);
  }, []);

  const loadBulkOffers = useCallback(async () => {
    const res = await fetch(getApiUrl("/checkers/admin/bulk-offers"), { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) setBulkOffers(data.data);
  }, []);

  const refreshAll = async () => {
    setLoading(true);
    try {
      await Promise.all([loadProducts(), loadPins(), loadSales(), loadBulkOffers()]);
    } finally {
      setLoading(false);
    }
  };

  // ── Bulk pricing actions ──
  const handleCreateOffer = async () => {
    const minQuantity = parseInt(offerQty, 10);
    const unitPrice = parseFloat(offerPrice);
    if (!Number.isFinite(minQuantity) || minQuantity < 2) {
      toast.error("Minimum quantity must be 2 or more");
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      toast.error("Enter a unit price greater than 0");
      return;
    }
    setSavingOffer(true);
    try {
      const res = await fetch(getApiUrl("/checkers/admin/bulk-offers"), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ type: offerType, minQuantity, unitPrice }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Bulk price added: ${minQuantity}+ for ${formatMoney(Number(unitPrice))} each`);
        setOfferQty("");
        setOfferPrice("");
        await loadBulkOffers();
      } else {
        toast.error(data.error || "Could not add the bulk price");
      }
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setSavingOffer(false);
    }
  };

  const handleToggleOffer = async (offer: BulkOffer) => {
    try {
      const res = await fetch(getApiUrl(`/checkers/admin/bulk-offers/${offer.id}`), {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ isActive: !offer.isActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(offer.isActive ? "Bulk price turned off" : "Bulk price turned on");
        await loadBulkOffers();
      } else {
        toast.error(data.error || "Could not update the bulk price");
      }
    } catch {
      toast.error("Network error. Please try again.");
    }
  };

  const handleDeleteOffer = async (offer: BulkOffer) => {
    if (!(await confirm({ title: `Remove the ${offer.type} ${offer.minQuantity}+ bulk price?`, tone: "danger", confirmLabel: "Remove" }))) return;
    try {
      const res = await fetch(getApiUrl(`/checkers/admin/bulk-offers/${offer.id}`), {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success("Bulk price removed");
        await loadBulkOffers();
      } else {
        toast.error(data.error || "Could not remove the bulk price");
      }
    } catch {
      toast.error("Network error. Please try again.");
    }
  };

  useEffect(() => { refreshAll(); }, []);

  useEffect(() => {
    const t = setTimeout(() => loadPins(), 400);
    return () => clearTimeout(t);
  }, [filterType, filterStatus, search, loadPins]);

  const handleSavePrice = async (type: string) => {
    const price = parseFloat(priceEdits[type] || "");
    if (isNaN(price) || price < 0) {
      toast.error("Enter a valid price");
      return;
    }
    setSavingPrice(type);
    try {
      const res = await fetch(getApiUrl(`/checkers/admin/products/${type}`), {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ price }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(`${type} price set to ${formatMoney(price)}`);
      loadProducts();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingPrice(null);
    }
  };

  const handleToggleActive = async (p: CheckerProduct) => {
    try {
      const res = await fetch(getApiUrl(`/checkers/admin/products/${p.type}`), {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ is_active: !p.isActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(`${p.type} ${!p.isActive ? "activated" : "deactivated"}`);
      loadProducts();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const handleAddSingle = async () => {
    if (!singleSerial.trim() || !singlePin.trim()) {
      toast.error("Enter serial and PIN");
      return;
    }
    setAddingSingle(true);
    try {
      const res = await fetch(getApiUrl("/checkers/admin/pins"), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ type: singleType, serial: singleSerial.trim(), pin: singlePin.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(`${singleType} code added`);
      setSingleSerial("");
      setSinglePin("");
      refreshAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setAddingSingle(false);
    }
  };

  const handleBulk = async () => {
    if (!bulkText.trim()) {
      toast.error("Paste codes first (one per line: SERIAL PIN)");
      return;
    }
    setUploading(true);
    try {
      const res = await fetch(getApiUrl("/checkers/admin/pins/bulk"), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ type: bulkType, text: bulkText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(data.message || "Bulk upload done");
      setBulkText("");
      refreshAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!(await confirm({ title: "Delete this code?", description: "Only unsold codes can be deleted.", tone: "danger", confirmLabel: "Delete" }))) return;
    try {
      const res = await fetch(getApiUrl(`/checkers/admin/pins/${id}`), { method: "DELETE", headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success("Code deleted");
      refreshAll();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-3xl font-extrabold flex items-center gap-2">
            <GraduationCap className="w-8 h-8 text-amber-500" /> Result checkers
          </h1>
          <p className="text-neutral-500 mt-1">Load WASSCE/BECE codes manually. Customers get them instantly on purchase.</p>
        </div>
        <Button variant="outline" onClick={refreshAll} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        {products.map((p) => (
          <Card key={p.type}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                {p.name}
                <Badge variant={p.stock > 0 ? "default" : "destructive"}>{p.stock} in stock</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2 items-end">
                <div className="flex-1">
                  <Label>Selling price (GHS)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={priceEdits[p.type] ?? String(p.price)}
                    onChange={(e) => setPriceEdits({ ...priceEdits, [p.type]: e.target.value })}
                  />
                </div>
                <Button onClick={() => handleSavePrice(p.type)} disabled={savingPrice === p.type}>
                  {savingPrice === p.type ? "Saving…" : "Save"}
                </Button>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-neutral-500">Sold: {p.sold} • Revenue: {formatMoney(Number(p.revenue))}</span>
                <label className="flex items-center gap-2">
                  <Switch checked={p.isActive} onCheckedChange={() => handleToggleActive(p)} />
                  {p.isActive ? "Active" : "Hidden"}
                </label>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* ── Bulk pricing tiers ── */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="w-5 h-5" />
            Bulk pricing
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-neutral-500">
            Set a lower price per checker for larger orders. Buyers see these on
            the storefront and pay the tier price for the whole order.
          </p>

          {/* Existing tiers */}
          {bulkOffers.length === 0 ? (
            <p className="text-sm text-neutral-400 py-2">No bulk prices yet.</p>
          ) : (
            <div className="space-y-2">
              {bulkOffers.map((offer) => (
                <div
                  key={offer.id}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-lg border p-3",
                    offer.isActive ? "border-neutral-200 bg-white" : "border-neutral-200 bg-neutral-50 opacity-70"
                  )}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-neutral-900">
                      {offer.type} · {offer.minQuantity}+ checkers
                    </p>
                    <p className="text-xs text-neutral-500">
                      {formatMoney(Number(offer.unitPrice))} each
                      {!offer.isActive && " · turned off"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Switch checked={offer.isActive} onCheckedChange={() => handleToggleOffer(offer)} />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-9 w-9 p-0 text-red-600 hover:bg-red-50"
                      onClick={() => handleDeleteOffer(offer)}
                      aria-label="Remove bulk price"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add a tier */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end border-t border-neutral-100 pt-4">
            <div>
              <Label>Checker</Label>
              <Select value={offerType} onValueChange={setOfferType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="WASSCE">WASSCE</SelectItem>
                  <SelectItem value="BECE">BECE</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>From quantity</Label>
              <Input
                type="number"
                min="2"
                placeholder="10"
                value={offerQty}
                onChange={(e) => setOfferQty(e.target.value)}
              />
            </div>
            <div>
              <Label>Unit price (GHS)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="15.00"
                value={offerPrice}
                onChange={(e) => setOfferPrice(e.target.value)}
              />
            </div>
            <Button onClick={handleCreateOffer} disabled={savingOffer} className="h-10">
              <Plus className="w-4 h-4 mr-2" />
              {savingOffer ? "Adding…" : "Add"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="stock" className="space-y-4">
        <TabsList>
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="add">Add codes</TabsTrigger>
          <TabsTrigger value="sales">Sales</TabsTrigger>
        </TabsList>

        <TabsContent value="stock">
          <Card>
            <CardContent className="p-4">
              <div className="flex flex-col md:flex-row gap-2 mb-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-3 w-4 h-4 text-neutral-400" />
                  <Input placeholder="Search serial or PIN…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
                </div>
                <Select value={filterType} onValueChange={setFilterType}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="WASSCE">WASSCE</SelectItem>
                    <SelectItem value="BECE">BECE</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All status</SelectItem>
                    <SelectItem value="available">Available</SelectItem>
                    <SelectItem value="sold">Sold</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white border-b">
                    <tr className="text-left">
                      <th className="p-2">Type</th>
                      <th className="p-2">Serial</th>
                      <th className="p-2">PIN</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Buyer</th>
                      <th className="p-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pins.map((c) => (
                      <tr key={c.id} className="border-b">
                        <td className="p-2 font-semibold">{c.type}</td>
                        <td className="p-2 font-mono">{c.serial}</td>
                        <td className="p-2 font-mono">{c.status === "sold" ? "••••" : c.pin}</td>
                        <td className="p-2"><Badge variant={c.status === "available" ? "default" : "secondary"}>{c.status}</Badge></td>
                        <td className="p-2 text-xs">{c.sold_to_phone || "-"}</td>
                        <td className="p-2">
                          {c.status === "available" && (
                            <Button size="sm" variant="destructive" onClick={() => handleDelete(c.id)}>
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pins.length === 0 && <p className="text-sm text-neutral-500 p-4">No codes found. Add some in the “Add codes” tab.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="add" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Plus className="w-5 h-5" /> Add single code</CardTitle></CardHeader>
            <CardContent className="flex flex-col md:flex-row gap-2">
              <Select value={singleType} onValueChange={setSingleType}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="WASSCE">WASSCE</SelectItem>
                  <SelectItem value="BECE">BECE</SelectItem>
                </SelectContent>
              </Select>
              <Input placeholder="Serial" value={singleSerial} onChange={(e) => setSingleSerial(e.target.value)} />
              <Input placeholder="PIN" value={singlePin} onChange={(e) => setSinglePin(e.target.value)} />
              <Button onClick={handleAddSingle} disabled={addingSingle}>{addingSingle ? "Adding…" : "Add"}</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Upload className="w-5 h-5" /> Bulk upload</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2 items-center">
                <Select value={bulkType} onValueChange={setBulkType}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="WASSCE">WASSCE</SelectItem>
                    <SelectItem value="BECE">BECE</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Format hint */}
              <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800 space-y-1">
                <p className="font-bold">Accepted formats — paste any of these:</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
                  <div className="rounded bg-white border border-blue-100 p-2 font-mono text-[11px] text-neutral-700">
                    <p className="text-blue-600 font-bold mb-1">Voucher format (WhatsApp/PDF style):</p>
                    <p>Voucher #1:</p>
                    <p>  SERIAL: WGR250851475</p>
                    <p>  PIN: 671562812596</p>
                    <p>Voucher #2:</p>
                    <p>  SERIAL: WGR250851476</p>
                    <p>  PIN: 671562884261</p>
                  </div>
                  <div className="rounded bg-white border border-blue-100 p-2 font-mono text-[11px] text-neutral-700">
                    <p className="text-blue-600 font-bold mb-1">Simple format (one per line):</p>
                    <p>WGR250851475 671562812596</p>
                    <p>WGR250851476 671562884261</p>
                    <p className="text-neutral-400 mt-1">Also: comma, pipe or colon as separator</p>
                  </div>
                </div>
              </div>

              <Textarea
                rows={10}
                placeholder={"Paste your vouchers here — either voucher format or simple SERIAL PIN format..."}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                className="font-mono text-xs"
              />

              {/* Preview count */}
              {bulkText.trim() && (
                <p className="text-xs text-neutral-500">
                  {/* Quick count of SERIAL: lines = number of vouchers */}
                  Detected ~{(bulkText.match(/SERIAL\s*:/gi) || bulkText.trim().split('\n').filter(l => l.trim() && !l.match(/^voucher/i) && !l.match(/^PIN\s*:/i))).length} vouchers
                </p>
              )}

              <Button
                onClick={handleBulk}
                disabled={uploading || !bulkText.trim()}
                className="bg-blue-600 hover:bg-blue-700 text-white">
                {uploading ? "Uploading…" : `Upload ${bulkType} codes`}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sales">
          <Card>
            <CardContent className="p-4">
              <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white border-b">
                    <tr className="text-left">
                      <th className="p-2">Date</th>
                      <th className="p-2">Type</th>
                      <th className="p-2">Serial</th>
                      <th className="p-2">Buyer</th>
                      <th className="p-2">Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.map((s: any) => (
                      <tr key={s.id} className="border-b">
                        <td className="p-2 text-xs">{formatDateTime(s.created_at)}</td>
                        <td className="p-2 font-semibold">{s.type}</td>
                        <td className="p-2 font-mono">{s.serial}</td>
                        <td className="p-2">{s.buyer_phone || s.user_id?.slice(0, 8)}</td>
                        <td className="p-2">{formatMoney(Number(s.price))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {sales.length === 0 && <p className="text-sm text-neutral-500 p-4">No sales yet.</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </AdminLayout>
  );
}
