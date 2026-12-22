import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";

export default function WhatsAppFAB() {
  // Admin WhatsApp channel link
  const whatsappChannelLink = "https://whatsapp.com/channel/0029Vb4UXrU0VycQKkVDsm1G";
  // Admin WhatsApp number: +233 55 035 6817
  const adminWhatsAppNumber = "233200000000";
  const [whatsappUrl, setWhatsappUrl] = useState(whatsappChannelLink);
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    // Load WhatsApp number from platform settings (fallback to channel link)
    const loadWhatsAppSettings = () => {
      const savedSettings = localStorage.getItem("platformSettings");
      if (savedSettings) {
        try {
          const settings = JSON.parse(savedSettings);
          // Use admin MoMo number if available, otherwise use channel link
          const phoneNumber = settings.adminMoMoNumber;
          if (phoneNumber) {
            // Format for WhatsApp: remove leading 0, add country code if not present
            let formattedNumber = phoneNumber.replace(/^0/, ""); // Remove leading 0
            if (!formattedNumber.startsWith("233")) {
              formattedNumber = `233${formattedNumber}`; // Add Ghana country code
            }
            setWhatsappUrl(`https://wa.me/${formattedNumber}`);
          } else {
            // Use channel link as default
            setWhatsappUrl(whatsappChannelLink);
          }
        } catch (error) {
          console.warn("Error loading WhatsApp settings:", error);
          // Fallback to channel link
          setWhatsappUrl(whatsappChannelLink);
        }
      } else {
        // Use channel link as default
        setWhatsappUrl(whatsappChannelLink);
      }
    };

    loadWhatsAppSettings();

    // Listen for settings updates
    const handleStorageChange = () => {
      loadWhatsAppSettings();
    };

    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener("storage", handleStorageChange);
    };
  }, [whatsappChannelLink]);

  // Hide on scroll down, show on scroll up
  useEffect(() => {
    let lastScrollY = window.scrollY;
    let ticking = false;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentScrollY = window.scrollY;
          // Show if scrolled up or at top, hide if scrolled down significantly
          if (currentScrollY < lastScrollY || currentScrollY < 100) {
            setIsVisible(true);
          } else if (currentScrollY > lastScrollY && currentScrollY > 200) {
            setIsVisible(false);
          }
          lastScrollY = currentScrollY;
          ticking = false;
        });
        ticking = true;
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "fixed bottom-24 right-4 z-50 flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 md:bottom-6 md:right-6 bg-white hover:bg-white-400 active:bg-[#1DA851] text-white rounded-full shadow-lg hover:shadow-xl transition-all duration-300 group",
        isVisible ? "opacity-100 translate-y-0 scale-100" : "opacity-0 translate-y-4 scale-95 pointer-events-none"
      )}
      aria-label="Follow BILLION_OFFICIAL on WhatsApp"
      title="Follow BILLION_OFFICIAL channel on WhatsApp"
    >
      <img 
        src="/whatsapp.png" 
        alt="WhatsApp" 
        className="w-6 h-6 sm:w-7 sm:h-7 object-contain"
      />
      {/* Pulse animation */}
      <span className="absolute inset-0 rounded-full bg-[#25D366] animate-ping opacity-20" />
    </a>
  );
}
