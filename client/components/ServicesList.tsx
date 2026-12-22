import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import { SUPPORT_WHATSAPP } from "@/components/StorefrontLayout";
import { getApiUrl } from "@/utils/api-config";
import { formatMoney } from "@/lib/format";

interface Service {
  id: string;
  name: string;
  price: number | null;
  note: string | null;
}

interface ServiceGroup {
  id: string;
  name: string;
  services: Service[];
}

/** WhatsApp chat with the admin, the service already named in the message. */
function whatsappLink(intro: string, group: string, service: Service) {
  const price = service.price !== null ? ` (${formatMoney(service.price)})` : "";
  const text = `${intro} I am interested in ${service.name}${price} from ${group}.`;
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

/**
 * The admin's services, grouped. No forms: each one opens a WhatsApp chat
 * with the admin. `intro` opens the message, e.g. "Hello, I am Kofi, an agent."
 */
export default function ServicesList({ intro = "Hello," }: { intro?: string }) {
  const [groups, setGroups] = useState<ServiceGroup[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(getApiUrl("/agent-services"));
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data.success) setGroups(Array.isArray(data.data) ? data.data : []);
        else {
          setError(data.error || "Could not load services.");
          setGroups([]);
        }
      } catch {
        if (!cancelled) {
          setError("Could not reach the server. Please try again.");
          setGroups([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (groups === null) {
    return (
      <div className="mt-10 flex justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-neutral-400" />
      </div>
    );
  }
  if (error) {
    return <p className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  }
  if (groups.length === 0) {
    return (
      <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-8 text-center">
        <Sparkles className="mx-auto h-8 w-8 text-neutral-300" />
        <p className="mt-3 font-semibold text-neutral-800">No services yet</p>
        <p className="mt-1 text-sm text-neutral-500">Check back soon.</p>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      {groups.map((group) => (
        <section key={group.id}>
          <h2 className="text-lg font-bold text-neutral-900">{group.name}</h2>
          <ul className="mt-3 space-y-3">
            {group.services.map((service) => (
              <li
                key={service.id}
                className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-neutral-900">{service.name}</p>
                  {service.note && <p className="mt-0.5 text-sm text-neutral-600">{service.note}</p>}
                  {service.price !== null && (
                    <p className="mt-1 text-sm font-bold text-neutral-900">{formatMoney(service.price)}</p>
                  )}
                </div>
                <a
                  href={whatsappLink(intro, group.name, service)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
                >
                  <WhatsAppIcon className="h-4 w-4" />
                  Chat on WhatsApp
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
