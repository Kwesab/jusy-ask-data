import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Check, Copy, AlertTriangle, ChevronDown, ChevronRight,
  Code2, Zap, Globe,
} from "lucide-react";
import { cn } from "@/lib/utils";
import CodeBlock from "@/components/CodeBlock";

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_URL =
  typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.host}`
    : "https://your-domain.com";

function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return { copied, copy };
}

/** Inline copy button — always visible (not hover-only, works on touch) */
function CopyBtn({ text, className }: { text: string; className?: string }) {
  const { copied, copy } = useCopy(text);
  return (
    <button
      onClick={copy}
      aria-label="Copy to clipboard"
      className={cn(
        "flex items-center gap-1 text-xs rounded px-1.5 py-1 transition-colors",
        "text-neutral-400 hover:text-neutral-700 active:text-neutral-900",
        className,
      )}
    >
      {copied
        ? <Check className="w-3.5 h-3.5 text-green-500" />
        : <Copy className="w-3.5 h-3.5" />}
      <span className="sr-only sm:not-sr-only">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function Section({ id, children }: { id: string; children: React.ReactNode }) {
  return <section id={id} className="scroll-mt-20">{children}</section>;
}

const METHOD_COLORS: Record<string, string> = {
  GET:    "bg-green-100 text-green-800",
  POST:   "bg-blue-100  text-blue-800",
  DELETE: "bg-red-100   text-red-800",
  PATCH:  "bg-orange-100 text-orange-800",
};

interface Endpoint {
  method: string;
  path: string;
  title: string;
  desc: string;
  params?: [string, string, string][];
  body?: [string, string, string][];
  response: string;
}

function ParamTable({ rows }: { rows: [string, string, string][] }) {
  return (
    <div className="rounded-lg border border-neutral-200 divide-y divide-neutral-100 overflow-hidden">
      {rows.map(([name, type, desc]) => (
        <div key={name} className="flex flex-col sm:flex-row sm:items-start gap-0.5 sm:gap-3 px-3 py-2.5 text-xs bg-white">
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <code className="font-mono text-violet-700 font-medium">{name}</code>
            <span className="text-neutral-400 sm:w-14">{type}</span>
          </div>
          <span className="text-neutral-600 pl-0 sm:pt-0.5">{desc}</span>
        </div>
      ))}
    </div>
  );
}

function EndpointCard({ ep }: { ep: Endpoint }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-neutral-200 rounded-xl overflow-hidden">
      {/* Header — tap anywhere to expand */}
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-3 bg-white hover:bg-neutral-50 active:bg-neutral-100 transition-colors text-left"
      >
        {/* Method badge — fixed width so path stays aligned */}
        <span
          className={cn(
            "text-xs font-bold px-2 py-0.5 rounded shrink-0 w-12 text-center",
            METHOD_COLORS[ep.method] ?? "bg-neutral-100 text-neutral-700",
          )}
        >
          {ep.method}
        </span>

        {/* Path — truncates gracefully on small screens */}
        <code className="text-xs sm:text-sm font-mono text-neutral-800 flex-1 min-w-0 truncate">
          /api/v1{ep.path}
        </code>

        {/* Title — hidden on very small screens, shown from sm */}
        <span className="hidden sm:block text-xs text-neutral-400 shrink-0 max-w-[120px] truncate mr-1">
          {ep.title}
        </span>

        {open
          ? <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" />
          : <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />}
      </button>

      {/* Body */}
      {open && (
        <div className="border-t border-neutral-100 bg-neutral-50 px-3 sm:px-4 py-4 space-y-4">
          {/* Show title on mobile since it's hidden in header */}
          <p className="text-sm font-semibold text-neutral-800 sm:hidden">{ep.title}</p>

          <p className="text-sm text-neutral-600">{ep.desc}</p>

          {ep.params && ep.params.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-2">
                Query parameters
              </p>
              <ParamTable rows={ep.params} />
            </div>
          )}

          {ep.body && ep.body.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-2">
                Request Body (JSON)
              </p>
              <ParamTable rows={ep.body} />
            </div>
          )}

          <div>
            <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-2">
              Response
            </p>
            <CodeBlock code={ep.response} filename="Response" language="json" maxLines={16} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Endpoints data ────────────────────────────────────────────────────────────

const ENDPOINTS: Endpoint[] = [
  {
    method: "GET", path: "/packages", title: "List packages",
    desc: "Returns all active, visible data packages your key is permitted to see. \"price\" is exactly what an order for that package deducts from your wallet. Filter by network and paginate as needed.",
    params: [
      ["network", "string", "Optional. mtn | telecel | at-ishare | at-bigtime"],
      ["page",    "number", "Page number, default 1"],
      ["limit",   "number", "Results per page, max 100, default 50"],
    ],
    response: `{
  "success": true,
  "data": {
    "packages": [
      {
        "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        "name": "MTN 1GB",
        "size": "1GB",
        "network": "mtn",
        "price": 7.50,
        "expiryDays": 30,
        "hasExpiry": true,
        "isAvailable": true
      }
    ],
    "pagination": {
      "total": 42,
      "page": 1,
      "limit": 50,
      "pages": 1
    }
  }
}`,
  },
  {
    method: "GET", path: "/packages/:id", title: "Get package",
    desc: "Fetch full details for a single package by its UUID.",
    response: `{
  "success": true,
  "data": {
    "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
    "name": "MTN 1GB",
    "size": "1GB",
    "network": "mtn",
    "price": 7.50,
    "expiryDays": 30,
    "hasExpiry": true,
    "isAvailable": true
  }
}`,
  },
  {
    method: "POST", path: "/orders", title: "Place order",
    desc: "Deducts the package price from your wallet and sends the data to the recipient. Your API key determines which wallet is debited. No userId needed. Send your own reference (e.g. your order number) to make retries safe: repeating a request with a reference you've already used returns that first order with \"duplicate\": true and charges nothing.",
    body: [
      ["packageId",   "string", "Required. UUID of the package to purchase"],
      ["phoneNumber", "string", "Required. Recipient's full 10-digit number (e.g. 0241234567), matching the package network"],
      ["reference",   "string", "Recommended. Your own unique reference, 1 to 64 letters, digits, - or _. If omitted, one is generated (DEV-…)"],
    ],
    response: `{
  "success": true,
  "data": {
    "orderId": "uuid",
    "id": "uuid",
    "reference": "your-order-1042",
    "status": "pending",
    "amount": 7.50,
    "network": "mtn",
    "packageName": "MTN 1GB",
    "packageSize": "1GB",
    "phoneNumber": "0241234567",
    "createdAt": "2026-10-26T10:30:00.000Z",
    "completedAt": null,
    "message": "Order placed. Poll GET /api/v1/orders/:reference to track status."
  }
}`,
  },
  {
    method: "GET", path: "/orders/:reference", title: "Check order",
    desc: "Track delivery status with the reference from POST /orders (or the order id). pending → processing → completed (delivered). failed means it didn't go through and the office will resend or refund it; rejected means it was refunded to your wallet. Poll every 30–60 seconds.",
    response: `{
  "success": true,
  "data": {
    "id": "uuid",
    "reference": "your-order-1042",
    "status": "completed",
    "phoneNumber": "0241234567",
    "network": "mtn",
    "packageName": "MTN 1GB",
    "packageSize": "1GB",
    "amount": 7.50,
    "createdAt": "2024-01-15T10:30:00.000Z",
    "completedAt": "2024-01-15T10:31:45.000Z"
  }
}`,
  },
  {
    method: "GET", path: "/orders", title: "List orders",
    desc: "Returns your order history scoped to your API key's account. Supports status filtering and pagination.",
    params: [
      ["status", "string", "Optional. pending | processing | completed | failed | rejected"],
      ["page",   "number", "Page number, default 1"],
      ["limit",  "number", "Results per page, max 100, default 20"],
    ],
    response: `{
  "success": true,
  "data": {
    "orders": [
      { "id": "...", "status": "completed", "amount": 7.50, "..." : "..." }
    ],
    "pagination": {
      "total": 10,
      "page": 1,
      "limit": 20,
      "pages": 1
    }
  }
}`,
  },
  {
    method: "GET", path: "/balance", title: "Balance & usage",
    desc: "Returns the wallet balance of your bound account and your current API usage counters.",
    response: `{
  "success": true,
  "data": {
    "walletBalance": 120.50,
    "user": {
      "name": "John Doe",
      "phone": "0241234567",
      "role": "agent"
    },
    "usage": {
      "requestsToday": 12,
      "dailyLimit": 500,
      "requestsThisMonth": 340,
      "monthlyLimit": 5000
    }
  }
}`,
  },
];

// ── Page ──────────────────────────────────────────────────────────────────────

export default function DeveloperDocs() {
  return (
    <div className="min-h-screen bg-white">

      {/* ── Sticky nav ─────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-neutral-200">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Code2 className="w-4 h-4 text-neutral-700 shrink-0" />
            <span className="font-semibold text-neutral-900 text-sm truncate">Developer API</span>
            <span className="text-xs bg-neutral-100 text-neutral-500 px-2 py-0.5 rounded-full font-mono shrink-0">
              v1
            </span>
          </div>
          <Link
            to="/"
            className="text-sm text-neutral-500 hover:text-neutral-900 transition-colors shrink-0"
          >
            ← Back
          </Link>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-8 sm:py-12 space-y-12 sm:space-y-16">

        {/* ── Hero ───────────────────────────────────────────────────────────── */}
        <div>
          <h1 className="text-2xl sm:text-4xl font-bold text-neutral-900 tracking-tight leading-tight">
            Build your own<br className="sm:hidden" /> data store
          </h1>
          <p className="mt-3 sm:mt-4 text-base sm:text-lg text-neutral-500 leading-relaxed max-w-xl">
            Use the REST API to browse packages, place orders, and track deliveries,
            all backed by our platform. You handle your customers; we handle dispatch.
          </p>

          {/* Base URL pill — truncates on mobile, full on larger screens */}
          <div className="mt-5 inline-flex items-center gap-2 bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2 max-w-full overflow-hidden">
            <Globe className="w-4 h-4 text-neutral-400 shrink-0" />
            <code className="font-mono text-xs sm:text-sm text-neutral-700 truncate min-w-0">
              {BASE_URL}/api/v1
            </code>
            <CopyBtn
              text={`${BASE_URL}/api/v1`}
              className="shrink-0"
            />
          </div>
        </div>

        {/* ── Authentication ──────────────────────────────────────────────────── */}
        <Section id="auth">
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 mb-4">Authentication</h2>
          <div className="space-y-4">
            <p className="text-sm sm:text-base text-neutral-600">
              Every request must include your API key in the{" "}
              <code className="bg-neutral-100 px-1.5 py-0.5 rounded text-xs sm:text-sm font-mono">
                X-API-Key
              </code>{" "}
              header. Contact the platform admin to get your key.
            </p>

            <CodeBlock filename="Request" language="http" code={`GET /api/v1/packages HTTP/1.1\nX-API-Key: btk_a1b2c3d4_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`} />

            <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-3 sm:p-4">
              <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
              <div className="text-sm text-amber-800 space-y-1">
                <p className="font-semibold">Keep your key secret</p>
                <p className="text-xs sm:text-sm">
                  Never put it in client-side JavaScript, HTML, or public repos.
                  All API calls must come from your server backend.
                </p>
              </div>
            </div>

            <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3 sm:p-4 text-sm text-neutral-700 space-y-1.5">
              <p className="font-semibold text-neutral-900">How billing works</p>
              <p className="text-xs sm:text-sm text-neutral-600">
                Your API key is bound to your platform account. Every order deducts the package's
                listed price (reseller price) from your wallet balance. Top up your wallet in your
                account dashboard before going live.
              </p>
            </div>
          </div>
        </Section>

        {/* ── Endpoints ──────────────────────────────────────────────────────── */}
        <Section id="endpoints">
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 mb-1">Endpoints</h2>
          <p className="text-neutral-500 text-sm mb-4">Tap an endpoint to expand its details.</p>
          <div className="space-y-2">
            {ENDPOINTS.map(ep => (
              <EndpointCard key={ep.method + ep.path} ep={ep} />
            ))}
          </div>
        </Section>

        {/* ── Error codes ────────────────────────────────────────────────────── */}
        <Section id="errors">
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 mb-2">Error codes</h2>
          <p className="text-neutral-500 text-xs sm:text-sm mb-4">
            All errors return{" "}
            <code className="bg-neutral-100 px-1.5 py-0.5 rounded font-mono text-xs">
              {"{ \"success\": false, \"error\": \"reason\" }"}
            </code>
          </p>
          <div className="border border-neutral-200 rounded-xl overflow-hidden">
            {[
              ["400", "Invalid request, e.g. the phone number isn't a full 10-digit number, or the network is wrong"],
              ["401", "Missing or invalid API key (the key must be in the X-API-Key header, not the URL)"],
              ["402", "Insufficient wallet balance"],
              ["403", "Key revoked or network not permitted"],
              ["404", "Resource not found"],
              ["429", "Rate limit reached (daily or monthly)"],
              ["500", "Server error. Retry with backoff"],
              ["503", "Service temporarily unavailable"],
            ].map(([code, msg], i, arr) => (
              <div
                key={code}
                className={cn(
                  "flex items-start sm:items-center gap-3 px-3 sm:px-4 py-3 text-sm bg-white",
                  i < arr.length - 1 && "border-b border-neutral-100",
                )}
              >
                <span className="font-mono font-bold text-red-600 w-9 shrink-0 pt-0.5 sm:pt-0">
                  {code}
                </span>
                <span className="text-neutral-600 text-xs sm:text-sm">{msg}</span>
              </div>
            ))}
          </div>
        </Section>

        {/* ── Order statuses ──────────────────────────────────────────────────── */}
        <Section id="statuses">
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 mb-4">Order statuses</h2>
          <div className="border border-neutral-200 rounded-xl overflow-hidden">
            {[
              ["pending",    "neutral", "Queued for dispatch"],
              ["processing", "blue",    "Processing"],
              ["completed",  "green",   "Data delivered to recipient"],
              ["failed",     "red",     "Delivery failed. Wallet may be refunded"],
              ["rejected",   "orange",  "Rejected by admin or provider"],
            ].map(([status, color, desc], i, arr) => {
              const badge: Record<string, string> = {
                neutral: "bg-neutral-100 text-neutral-700",
                blue:    "bg-blue-100 text-blue-800",
                green:   "bg-green-100 text-green-800",
                red:     "bg-red-100 text-red-800",
                orange:  "bg-orange-100 text-orange-800",
              };
              return (
                <div
                  key={status}
                  className={cn(
                    "flex items-start sm:items-center gap-3 px-3 sm:px-4 py-3 bg-white",
                    i < arr.length - 1 && "border-b border-neutral-100",
                  )}
                >
                  <span
                    className={cn(
                      "px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 text-center w-24",
                      badge[color],
                    )}
                  >
                    {status}
                  </span>
                  <span className="text-neutral-600 text-xs sm:text-sm pt-0.5 sm:pt-0">
                    {desc}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>

        {/* ── Quick-start ─────────────────────────────────────────────────────── */}
        <Section id="quickstart">
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 mb-1">
            Quick-start (Node.js)
          </h2>
          <p className="text-neutral-500 text-xs sm:text-sm mb-4">
            A minimal server-side example. Never call the API directly from the browser.
          </p>
          <CodeBlock filename="server.js" language="js" maxLines={18} code={`// server.js: run with Node.js, never in the browser
const BASE = "${BASE_URL}/api/v1";
const KEY  = process.env.API_KEY; // set in your environment

const headers = {
  "X-API-Key": KEY,
  "Content-Type": "application/json",
};

// 1. Browse packages
async function getPackages(network = "mtn") {
  const res = await fetch(\`\${BASE}/packages?network=\${network}\`, { headers });
  return res.json();
}

// 2. Place an order — pass your own order number as the reference so a
//    retry after a timeout can never charge you twice.
async function placeOrder(packageId, phoneNumber, reference) {
  const res = await fetch(\`\${BASE}/orders\`, {
    method: "POST",
    headers,
    body: JSON.stringify({ packageId, phoneNumber, reference }),
  });
  return res.json();
}

// 3. Poll for delivery status
async function checkStatus(reference) {
  const res = await fetch(\`\${BASE}/orders/\${reference}\`, { headers });
  return res.json();
}

// 4. Check wallet balance
async function getBalance() {
  const res = await fetch(\`\${BASE}/balance\`, { headers });
  return res.json();
}

// Example flow
const { data } = await getPackages("mtn");
const pkg = data.packages[0];

const order = await placeOrder(pkg.id, "0241234567", "my-order-1042");
console.log("Reference:", order.data.reference);

const status = await checkStatus(order.data.reference);
console.log("Status:", status.data.status);`} />
        </Section>

        {/* ── Footer ──────────────────────────────────────────────────────────── */}
        <footer className="border-t border-neutral-100 pt-6 sm:pt-8 text-xs sm:text-sm text-neutral-400">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span>Need help? Contact the platform admin.</span>
            <div className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" />
              <span>Powered by JEHUCAL E-Business Centre</span>
            </div>
          </div>
        </footer>

      </div>
    </div>
  );
}
