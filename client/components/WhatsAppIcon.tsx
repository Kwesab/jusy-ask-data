import { cn } from "@/lib/utils";

/**
 * The official WhatsApp mark (public/whatsapp.png) as a decorative icon.
 * Links using it must carry their own accessible name (aria-label/title).
 */
export default function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <img
      src="/whatsapp.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn("h-4 w-4 object-contain", className)}
    />
  );
}
