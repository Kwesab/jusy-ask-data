// Network logo component for consistent network branding
// Logos render at ~40px — request small files, not 800px originals.
export default function NetworkLogo({ network, className = "w-12 h-12", alt }: { network: string; className?: string; alt?: string }) {
  const safeNetwork = network || "";
  const networkLower = safeNetwork.toLowerCase();
  
  const getLogo = () => {
    if (networkLower.includes("mtn")) {
      return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2Fee3073e4652c454699b2328fdbc7a8cb?format=webp&width=96";
    }
    if (networkLower.includes("telecel")) {
      return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F62b36e8337274896a9f30d9b516412a5?format=webp&width=96";
    }
    if (networkLower.includes("at") || networkLower.includes("airteltigo")) {
      return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F6c4a0ff5f390472b93465e6eac027df9?format=webp&width=96";
    }
    return null;
  };

  const logoUrl = getLogo();
  const logoAlt = alt || `${safeNetwork} Logo`;

  if (!logoUrl) {
    return (
      <div className={`${className} rounded-lg bg-neutral-200 flex items-center justify-center text-neutral-600 text-xs font-bold`}>
        {safeNetwork.slice(0, 3).toUpperCase() || "-"}
      </div>
    );
  }

  return (
    <img
      src={logoUrl}
      alt={logoAlt}
      className={`${className} rounded-lg object-contain`}
      loading="lazy"
    />
  );
}





