import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2, Plus, Trash2, Pencil, Check, X, Eye, EyeOff, MessageCircle, Store } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { StoreCardsManager } from "./AdminStoreCards";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/app/notify";
import { getApiUrl } from "@/utils/api-config";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

interface AgentService {
  id: string;
  groupId: string;
  name: string;
  price: number | null;
  note: string | null;
  isActive: boolean;
}

interface ServiceGroup {
  id: string;
  name: string;
  services: AgentService[];
}

const authHeaders = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

async function send(path: string, method: string, body?: unknown) {
  const res = await fetch(getApiUrl(path), {
    method,
    headers: authHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw data;
  return data;
}

const EMPTY_DRAFT = { name: "", price: "", note: "" };

/**
 * Services on the Other services page. People chat with the admin on
 * WhatsApp; adding a service sends everyone an in-app notification.
 */
function OtherServicesManager() {
  const [groups, setGroups] = useState<ServiceGroup[] | null>(null);
  const [newGroup, setNewGroup] = useState("");
  const [drafts, setDrafts] = useState<Record<string, typeof EMPTY_DRAFT>>({});
  const [editingGroup, setEditingGroup] = useState<{ id: string; name: string } | null>(null);
  const [editingService, setEditingService] = useState<{ id: string; name: string; price: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await fetch(getApiUrl("/admin/agent-services"), { headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) setGroups(data.data);
      else {
        notify.error(data, "Could not load services.");
        setGroups([]);
      }
    } catch {
      notify.network();
      setGroups([]);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try {
      await action();
      if (success) notify.success(success);
      await load();
      return true;
    } catch (error) {
      notify.error(error, "Could not save. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addGroup = async () => {
    if (!newGroup.trim()) return;
    if (await run(() => send("/admin/agent-services/groups", "POST", { name: newGroup }), "Group added.")) {
      setNewGroup("");
    }
  };

  const draftFor = (groupId: string) => drafts[groupId] ?? EMPTY_DRAFT;
  const setDraft = (groupId: string, patch: Partial<typeof EMPTY_DRAFT>) =>
    setDrafts((d) => ({ ...d, [groupId]: { ...draftFor(groupId), ...patch } }));

  const addService = async (groupId: string) => {
    const draft = draftFor(groupId);
    if (!draft.name.trim()) {
      notify.error("Enter the service name.");
      return;
    }
    const ok = await run(
      () => send("/admin/agent-services/services", "POST", { groupId, ...draft }),
      "Service added. Agents and sub-agents have been notified.",
    );
    if (ok) setDrafts((d) => ({ ...d, [groupId]: EMPTY_DRAFT }));
  };

  const saveService = async () => {
    if (!editingService) return;
    const { id, ...body } = editingService;
    if (await run(() => send(`/admin/agent-services/services/${id}`, "PUT", body), "Service saved.")) {
      setEditingService(null);
    }
  };

  const saveGroup = async () => {
    if (!editingGroup) return;
    if (await run(() => send(`/admin/agent-services/groups/${editingGroup.id}`, "PUT", { name: editingGroup.name }), "Group saved.")) {
      setEditingGroup(null);
    }
  };

  return (
        <div className="space-y-6">
          <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
            Everyone sees these on the Other services page. They chat with you on WhatsApp, with no
            forms. Adding a service notifies everyone in the app. Price is optional.
          </p>
          <div className="flex flex-col gap-2 rounded-2xl border border-neutral-200 bg-white p-4 sm:flex-row">
            <Input
              value={newGroup}
              onChange={(e) => setNewGroup(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void addGroup()}
              placeholder="New group name, e.g. Business services"
              className="h-11"
            />
            <Button className="h-11 shrink-0" disabled={busy || !newGroup.trim()} onClick={() => void addGroup()}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add group
            </Button>
          </div>

          {groups === null ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-8 w-8 animate-spin text-neutral-400" />
            </div>
          ) : groups.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
              No groups yet. Add a group above, then add services to it.
            </p>
          ) : (
            groups.map((group) => {
              const draft = draftFor(group.id);
              return (
                <section key={group.id} className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">
                  <div className="flex items-center gap-2">
                    {editingGroup?.id === group.id ? (
                      <>
                        <Input
                          value={editingGroup.name}
                          onChange={(e) => setEditingGroup({ ...editingGroup, name: e.target.value })}
                          onKeyDown={(e) => e.key === "Enter" && void saveGroup()}
                          className="h-10"
                          autoFocus
                        />
                        <Button size="sm" className="h-10" disabled={busy} onClick={() => void saveGroup()} aria-label="Save group name">
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="ghost" className="h-10" onClick={() => setEditingGroup(null)} aria-label="Cancel">
                          <X className="h-4 w-4" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <h2 className="flex-1 text-lg font-bold text-neutral-900">{group.name}</h2>
                        <Button size="sm" variant="outline" onClick={() => setEditingGroup({ id: group.id, name: group.name })} aria-label="Rename group">
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-red-600 hover:text-red-700"
                          disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Delete "${group.name}" and all its services?`)) return;
                            void run(() => send(`/admin/agent-services/groups/${group.id}`, "DELETE"), "Group deleted.");
                          }}
                          aria-label="Delete group"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>

                  <ul className="mt-3 divide-y divide-neutral-100">
                    {group.services.map((service) =>
                      editingService?.id === service.id ? (
                        <li key={service.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_8rem]">
                          <Input
                            value={editingService.name}
                            onChange={(e) => setEditingService({ ...editingService, name: e.target.value })}
                            placeholder="Service name"
                          />
                          <Input
                            value={editingService.price}
                            onChange={(e) => setEditingService({ ...editingService, price: e.target.value })}
                            placeholder="Price (optional)"
                            type="number"
                            min="0"
                            step="0.01"
                          />
                          <Input
                            value={editingService.note}
                            onChange={(e) => setEditingService({ ...editingService, note: e.target.value })}
                            placeholder="Short note (optional)"
                            className="sm:col-span-2"
                          />
                          <div className="flex gap-2 sm:col-span-2">
                            <Button disabled={busy} onClick={() => void saveService()}>Save</Button>
                            <Button variant="ghost" onClick={() => setEditingService(null)}>Cancel</Button>
                          </div>
                        </li>
                      ) : (
                        <li key={service.id} className={cn("flex items-start gap-3 py-3", !service.isActive && "opacity-50")}>
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-neutral-900">
                              {service.name}
                              {!service.isActive && <span className="ml-2 text-xs font-normal text-neutral-500">(hidden)</span>}
                            </p>
                            {service.note && <p className="text-sm text-neutral-500">{service.note}</p>}
                            <p className="text-sm font-semibold text-neutral-800">
                              {service.price !== null ? formatMoney(service.price) : "No price shown"}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void run(
                                () => send(`/admin/agent-services/services/${service.id}`, "PUT", { isActive: !service.isActive }),
                                service.isActive ? "Hidden from agents." : "Shown to agents.",
                              )
                            }
                            aria-label={service.isActive ? "Hide from agents" : "Show to agents"}
                          >
                            {service.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditingService({
                                id: service.id,
                                name: service.name,
                                price: service.price !== null ? String(service.price) : "",
                                note: service.note ?? "",
                              })
                            }
                            aria-label="Edit service"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-600 hover:text-red-700"
                            disabled={busy}
                            onClick={() => {
                              if (!window.confirm(`Delete "${service.name}"?`)) return;
                              void run(() => send(`/admin/agent-services/services/${service.id}`, "DELETE"), "Service deleted.");
                            }}
                            aria-label="Delete service"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </li>
                      ),
                    )}
                  </ul>

                  <div className="mt-3 grid gap-2 rounded-xl bg-neutral-50 p-3 sm:grid-cols-[1fr_8rem_auto]">
                    <Input
                      value={draft.name}
                      onChange={(e) => setDraft(group.id, { name: e.target.value })}
                      placeholder="New service name"
                      className="bg-white"
                    />
                    <Input
                      value={draft.price}
                      onChange={(e) => setDraft(group.id, { price: e.target.value })}
                      placeholder="Price (optional)"
                      type="number"
                      min="0"
                      step="0.01"
                      className="bg-white"
                    />
                    <Button disabled={busy || !draft.name.trim()} onClick={() => void addService(group.id)}>
                      <Plus className="mr-1.5 h-4 w-4" />
                      Add service
                    </Button>
                    <Input
                      value={draft.note}
                      onChange={(e) => setDraft(group.id, { note: e.target.value })}
                      placeholder="Short note for agents (optional)"
                      className="bg-white sm:col-span-3"
                    />
                  </div>
                </section>
              );
            })
          )}
        </div>
  );
}

type Destination = "store" | "services";

const DESTINATIONS: { key: Destination; title: string; detail: string; icon: typeof Store }[] = [
  { key: "store", title: "Store home page", detail: "A card with an image, description and button", icon: Store },
  { key: "services", title: "Other services page", detail: "A service people ask about on WhatsApp", icon: MessageCircle },
];

/**
 * One place to post to the store: the admin picks where an item goes (a
 * store home page card, or the Other services page) and adds it there.
 */
export default function AdminAgentServices() {
  const [params, setParams] = useSearchParams();
  const destination: Destination = params.get("to") === "store" ? "store" : "services";

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <h1 className="text-xl font-bold text-neutral-900">Store &amp; services</h1>
            <p className="mt-1 text-sm text-neutral-500">Choose where to post, then add your item.</p>
          </div>
        </div>

        <div className="container mx-auto max-w-4xl space-y-6 px-4 py-6">
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Where to post">
            {DESTINATIONS.map((d) => {
              const Icon = d.icon;
              const selected = destination === d.key;
              return (
                <button
                  key={d.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setParams(d.key === "store" ? { to: "store" } : {}, { replace: true })}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border-2 p-4 text-left transition-colors",
                    selected ? "border-neutral-900 bg-white" : "border-neutral-200 bg-white hover:border-neutral-400",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                      selected ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-600",
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span>
                    <span className="block font-semibold text-neutral-900">{d.title}</span>
                    <span className="block text-sm text-neutral-500">{d.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {destination === "store" ? <StoreCardsManager /> : <OtherServicesManager />}
        </div>
      </div>
    </AdminLayout>
  );
}
