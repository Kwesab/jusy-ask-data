import { Sparkles } from "lucide-react";
import StorefrontLayout from "@/components/StorefrontLayout";
import ServicesList from "@/components/ServicesList";

/** Public Services page, opened from the homepage card. */
export default function StoreServices() {
  return (
    <StorefrontLayout
      productName="Other services"
      nav={[{ label: "Track mine", href: "/check-order" }]}
    >
      <section className="bg-gradient-to-br from-violet-800 via-violet-900 to-indigo-950 text-white">
        <div className="container mx-auto max-w-2xl px-4 py-10 text-center sm:py-14">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
            <Sparkles className="h-4 w-4" />
            No forms to fill
          </span>
          <h1 className="mt-4 text-2xl font-bold leading-tight sm:text-3xl">Other services</h1>
          <p className="mt-3 text-white/80">
            Pick a service and chat with us on WhatsApp. We take it from there.
          </p>
        </div>
      </section>

      <section className="container mx-auto max-w-3xl px-4 pb-10">
        <ServicesList />
      </section>
    </StorefrontLayout>
  );
}
