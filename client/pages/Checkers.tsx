import { useState, useEffect, useCallback } from "react";
import { formatMoney, formatDateTime } from "@/lib/format";
import { useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { GraduationCap, Copy, CheckCircle, RefreshCw, Wallet } from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";

interface CheckerProduct {
  type: string;
  name: string;
  price: number;
  isActive: boolean;
  stock: number;
}

interface MyPin {
  id: string;
  type: string;
  serial: string;
  pin: string;
  price: number;
  created_at: string;
}

export default function Checkers() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [products, setProducts] = useState<CheckerProduct[]>([]);
  const [myPins, setMyPins] = useState<MyPin[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [buying, setBuying] = useState<string | null>(null);
  const [selected, setSelected] = useState<CheckerProduct | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [delivered, setDelivered] = useState<{ type: string; serial: string; pin: string; price: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    try {
      const res = await fetch(getApiUrl("/checkers"));
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && Array.isArray(data.data)) {
        setProducts(data.data.map((p: any) => ({ ...p, price: Number(p.price), stock: Number(p.stock) })));
      }
    } catch {
      // keep empty
    }
  }, []);

  const loadMyPins = useCallback(async (userId: string) => {
    try {
      const res = await fetch(getApiUrl(`/checkers/my/${userId}`), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && Array.isArray(data.data)) setMyPins(data.data);
    } catch {
      // keep empty
    }
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (!raw) {
      navigate("/login");
      return;
    }
    const u = JSON.parse(raw);
    setUser(u);
    (async () => {
      setIsLoading(true);
      await Promise.all([loadProducts(), loadMyPins(u.id)]);
      setIsLoading(false);
    })();
  }, [navigate, loadProducts, loadMyPins]);

  const handleBuy = async () => {
    if (!selected || !user) return;
    setBuying(selected.type);
    try {
      const res = await fetch(getApiUrl("/checkers/buy"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ userId: user.id, type: selected.type }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "We could not send that PIN. Please try again.");
      }
      setDelivered(data.data);
      setShowConfirm(false);
      toast.success(`${selected.type} checker delivered instantly!`);
      await Promise.all([loadProducts(), loadMyPins(user.id)]);
      if (typeof data.data?.newBalance === "number") {
        const updated = { ...user, walletBalance: data.data.newBalance };
        setUser(updated);
        localStorage.setItem("user", JSON.stringify(updated));
      }
    } catch (e: any) {
      toast.error(e.message || "Purchase failed");
    } finally {
      setBuying(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error("Copy failed. Select and copy manually");
    }
  };

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-white">
        <div className="container mx-auto px-4 py-6">
          {/* Header with Refresh */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-neutral-900">Result checkers</h1>
              <p className="text-sm text-neutral-500 mt-0.5">WASSCE &amp; BECE PINs, delivered instantly when you pay from your wallet.</p>
            </div>
            <button
              onClick={() => { loadProducts(); if (user) loadMyPins(user.id); }}
              disabled={isLoading}
              className="px-4 py-2 bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
              {isLoading ? "Loading..." : "Refresh"}
            </button>
          </div>

          {/* Wallet row */}
          {user && (
            <div className="mb-6 p-4 bg-white border border-neutral-200/60 rounded-xl flex items-center gap-3">
              <Wallet className="w-5 h-5 text-neutral-700" />
              <span className="text-sm text-neutral-500">Wallet balance:</span>
              <span className="text-lg font-extrabold text-neutral-900">{formatMoney(Number(user.walletBalance || 0))}</span>
              <Button size="sm" variant="outline" className="ml-auto h-8 px-3 text-xs" onClick={() => navigate("/wallet")}>Top up</Button>
            </div>
          )}

          {/* Products */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {products.map((p) => (
              <div
                key={p.type}
                onClick={() => {
                  if (!p.isActive || p.stock === 0 || p.price <= 0) return;
                  setSelected(p);
                  setDelivered(null);
                  setShowConfirm(true);
                }}
                className={`bg-white rounded-xl border p-4 transition-colors group
                  ${p.isActive && p.stock > 0 && p.price > 0
                    ? "border-neutral-200 cursor-pointer hover:border-neutral-300"
                    : "border-dashed border-neutral-300 opacity-70 cursor-not-allowed bg-neutral-50"
                  }`}
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-100 flex items-center justify-center">
                    <GraduationCap className="w-5 h-5 text-amber-700" />
                  </div>
                  <Badge variant={p.stock > 0 ? "secondary" : "destructive"} className="text-[11px]">
                    {p.stock > 0 ? `${p.stock} left` : "Out of stock"}
                  </Badge>
                </div>
                <h3 className="text-base font-bold text-neutral-900 mb-1">
                  {p.type}
                </h3>
                <p className="text-xs text-neutral-500 mb-3 line-clamp-2">
                  {p.name}: serial and PIN shown instantly
                </p>
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold text-amber-600">
                    {formatMoney(p.price)}
                  </span>
                  <Button
                    size="sm"
                    className={`text-white text-xs h-8 px-3
                      ${p.isActive && p.stock > 0 && p.price > 0
                        ? "bg-amber-500 hover:bg-amber-600"
                        : "bg-neutral-400 cursor-not-allowed hover:bg-neutral-400"
                      }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!p.isActive || p.stock === 0 || p.price <= 0) return;
                      setSelected(p);
                      setDelivered(null);
                      setShowConfirm(true);
                    }}
                    disabled={!p.isActive || p.stock === 0 || p.price <= 0}
                  >
                    {p.price <= 0 ? "No price" : p.stock === 0 ? "Sold out" : "Buy"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
          {!isLoading && products.length === 0 && (
            <div className="text-center py-6">
              <GraduationCap className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
              <h3 className="text-sm font-semibold mb-1">No checkers found</h3>
              <p className="text-muted-foreground text-xs">Checkers may be temporarily turned off by admin. Please check back later.</p>
            </div>
          )}

          {/* My checkers */}
          <div className="mt-8 bg-white rounded-xl border border-neutral-200/60 p-4 sm:p-6">
            <h2 className="text-lg font-bold text-neutral-900 mb-4">My checkers</h2>
            {myPins.length === 0 ? (
              <p className="text-sm text-neutral-500">No purchases yet. Your pins will appear here instantly after buying.</p>
            ) : (
              <div className="space-y-3">
                {myPins.map((m) => (
                  <div key={m.id} className="p-4 border border-neutral-200 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex-1">
                      <p className="text-base font-bold text-neutral-900">{m.type}</p>
                      <p className="text-xs text-neutral-500 font-mono">Serial: {m.serial}</p>
                      <p className="text-xs text-neutral-500 font-mono">PIN: {m.pin}</p>
                      <p className="text-xs text-neutral-400 mt-1">
                        {formatMoney(Number(m.price))} • {formatDateTime(m.created_at)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => copyText(`s-${m.id}`, m.serial)}>
                        {copied === `s-${m.id}` ? <CheckCircle className="w-4 h-4 mr-1" /> : <Copy className="w-4 h-4 mr-1" />} Serial
                      </Button>
                      <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => copyText(`p-${m.id}`, m.pin)}>
                        {copied === `p-${m.id}` ? <CheckCircle className="w-4 h-4 mr-1" /> : <Copy className="w-4 h-4 mr-1" />} PIN
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm purchase</DialogTitle>
            <DialogDescription>
              {selected && <>Buy 1 × {selected.name} for <b>{formatMoney(selected.price)}</b>? The PIN appears instantly and cannot be refunded once revealed.</>}
            </DialogDescription>
          </DialogHeader>
          {delivered ? (
            <div className="p-4 bg-neutral-50 border border-neutral-200 rounded-xl">
              <p className="font-bold text-neutral-900 flex items-center gap-2"><CheckCircle className="w-5 h-5 text-emerald-600" /> Delivered!</p>
              <p className="font-mono text-sm mt-2">Serial: {delivered.serial}</p>
              <p className="font-mono text-sm">PIN: {delivered.pin}</p>
              <div className="flex gap-2 mt-3">
                <Button size="sm" variant="outline" onClick={() => copyText("d-serial", delivered.serial)}>Copy serial</Button>
                <Button size="sm" variant="outline" onClick={() => copyText("d-pin", delivered.pin)}>Copy PIN</Button>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowConfirm(false)}>Cancel</Button>
            <Button className="bg-amber-500 hover:bg-amber-600" disabled={buying !== null} onClick={handleBuy}>
              {buying ? "Processing…" : "Pay & reveal PIN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
