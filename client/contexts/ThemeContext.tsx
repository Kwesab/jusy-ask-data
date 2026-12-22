import React, { createContext, useContext, useState, useEffect } from "react";

export interface Theme {
  id: string;
  name: string;
  description: string;
  colors: {
    background: string;
    foreground: string;
    card: string;
    cardForeground: string;
    primary: string;
    primaryForeground: string;
    secondary: string;
    secondaryForeground: string;
    muted: string;
    mutedForeground: string;
    accent: string;
    accentForeground: string;
    destructive: string;
    destructiveForeground: string;
    border: string;
    input: string;
    ring: string;
    gradientPrimary: string;
    gradientSecondary: string;
    gradientSuccess: string;
    gradientWarning: string;
    gradientDanger: string;
    gradientCard: string;
    bodyBackground: string;
  };
}

export const themes: Theme[] = [
  {
    id: "light-yellow",
    name: "Sunny Yellow",
    description: "Warm and welcoming yellow theme",
    colors: {
      background: "hsl(50 60% 96%)",
      foreground: "hsl(45 15% 25%)",
      card: "hsl(52 95% 98%)",
      cardForeground: "hsl(45 15% 25%)",
      primary: "hsl(45 95% 50%)",
      primaryForeground: "hsl(45 15% 15%)",
      secondary: "hsl(52 90% 92%)",
      secondaryForeground: "hsl(45 15% 35%)",
      muted: "hsl(52 85% 94%)",
      mutedForeground: "hsl(45 10% 45%)",
      accent: "hsl(52 90% 92%)",
      accentForeground: "hsl(45 15% 35%)",
      destructive: "hsl(0 84% 60%)",
      destructiveForeground: "hsl(52 95% 98%)",
      border: "hsl(52 80% 88%)",
      input: "hsl(52 90% 95%)",
      ring: "hsl(45 95% 50%)",
      gradientPrimary:
        "linear-gradient(135deg, #fbbf24 0%, #f59e0b 50%, #d97706 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #fef3c7 0%, #fde047 50%, #facc15 100%)",
      gradientSuccess: "linear-gradient(135deg, #84cc16 0%, #65a30d 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(254, 243, 199, 0.8) 0%, rgba(253, 230, 138, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #fffbeb 0%, #fef3c7 25%, #fde047 50%, #facc15 75%, #f59e0b 100%)",
    },
  },
  {
    id: "ocean-blue",
    name: "Ocean Blue",
    description: "Cool and professional blue theme",
    colors: {
      background: "hsl(210 40% 98%)",
      foreground: "hsl(222 47% 11%)",
      card: "hsl(0 0% 100%)",
      cardForeground: "hsl(222 47% 11%)",
      primary: "hsl(221 83% 53%)",
      primaryForeground: "hsl(210 40% 98%)",
      secondary: "hsl(210 40% 96%)",
      secondaryForeground: "hsl(222 47% 11%)",
      muted: "hsl(210 40% 96%)",
      mutedForeground: "hsl(215 16% 47%)",
      accent: "hsl(210 40% 96%)",
      accentForeground: "hsl(222 47% 11%)",
      destructive: "hsl(0 84% 60%)",
      destructiveForeground: "hsl(210 40% 98%)",
      border: "hsl(214 32% 91%)",
      input: "hsl(214 32% 91%)",
      ring: "hsl(221 83% 53%)",
      gradientPrimary:
        "linear-gradient(135deg, #3b82f6 0%, #1d4ed8 50%, #1e40af 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #dbeafe 0%, #93c5fd 50%, #60a5fa 100%)",
      gradientSuccess: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(219, 234, 254, 0.8) 0%, rgba(147, 197, 253, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 25%, #bae6fd 50%, #7dd3fc 75%, #38bdf8 100%)",
    },
  },
  {
    id: "forest-green",
    name: "Forest Green",
    description: "Natural and calming green theme",
    colors: {
      background: "hsl(140 30% 98%)",
      foreground: "hsl(140 10% 15%)",
      card: "hsl(0 0% 100%)",
      cardForeground: "hsl(140 10% 15%)",
      primary: "hsl(142 76% 36%)",
      primaryForeground: "hsl(140 30% 98%)",
      secondary: "hsl(140 30% 95%)",
      secondaryForeground: "hsl(140 10% 15%)",
      muted: "hsl(140 30% 95%)",
      mutedForeground: "hsl(140 8% 46%)",
      accent: "hsl(140 30% 95%)",
      accentForeground: "hsl(140 10% 15%)",
      destructive: "hsl(0 84% 60%)",
      destructiveForeground: "hsl(140 30% 98%)",
      border: "hsl(140 20% 88%)",
      input: "hsl(140 30% 95%)",
      ring: "hsl(142 76% 36%)",
      gradientPrimary:
        "linear-gradient(135deg, #22c55e 0%, #16a34a 50%, #15803d 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #dcfce7 0%, #bbf7d0 50%, #86efac 100%)",
      gradientSuccess: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(220, 252, 231, 0.8) 0%, rgba(187, 247, 208, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #f0fdf4 0%, #dcfce7 25%, #bbf7d0 50%, #86efac 75%, #4ade80 100%)",
    },
  },
  {
    id: "sunset-orange",
    name: "Sunset Orange",
    description: "Energetic and vibrant orange theme",
    colors: {
      background: "hsl(25 40% 98%)",
      foreground: "hsl(20 14% 20%)",
      card: "hsl(0 0% 100%)",
      cardForeground: "hsl(20 14% 20%)",
      primary: "hsl(24 95% 53%)",
      primaryForeground: "hsl(60 9% 98%)",
      secondary: "hsl(25 40% 95%)",
      secondaryForeground: "hsl(20 14% 20%)",
      muted: "hsl(25 40% 95%)",
      mutedForeground: "hsl(25 8% 45%)",
      accent: "hsl(25 40% 95%)",
      accentForeground: "hsl(20 14% 20%)",
      destructive: "hsl(0 84% 60%)",
      destructiveForeground: "hsl(60 9% 98%)",
      border: "hsl(25 30% 88%)",
      input: "hsl(25 40% 95%)",
      ring: "hsl(24 95% 53%)",
      gradientPrimary:
        "linear-gradient(135deg, #ff6b35 0%, #f7931e 50%, #ff8c00 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #ffedd5 0%, #fed7aa 50%, #fdba74 100%)",
      gradientSuccess: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(255, 237, 213, 0.8) 0%, rgba(254, 215, 170, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #fff7ed 0%, #ffedd5 25%, #fed7aa 50%, #fdba74 75%, #fb923c 100%)",
    },
  },
  {
    id: "royal-purple",
    name: "Royal Purple",
    description: "Elegant and sophisticated purple theme",
    colors: {
      background: "hsl(270 20% 98%)",
      foreground: "hsl(270 15% 15%)",
      card: "hsl(0 0% 100%)",
      cardForeground: "hsl(270 15% 15%)",
      primary: "hsl(270 91% 65%)",
      primaryForeground: "hsl(270 20% 98%)",
      secondary: "hsl(270 20% 95%)",
      secondaryForeground: "hsl(270 15% 15%)",
      muted: "hsl(270 20% 95%)",
      mutedForeground: "hsl(270 8% 45%)",
      accent: "hsl(270 20% 95%)",
      accentForeground: "hsl(270 15% 15%)",
      destructive: "hsl(0 84% 60%)",
      destructiveForeground: "hsl(270 20% 98%)",
      border: "hsl(270 15% 88%)",
      input: "hsl(270 20% 95%)",
      ring: "hsl(270 91% 65%)",
      gradientPrimary:
        "linear-gradient(135deg, #8b5cf6 0%, #7c3aed 50%, #6d28d9 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #f3e8ff 0%, #e9d5ff 50%, #ddd6fe 100%)",
      gradientSuccess: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(243, 232, 255, 0.8) 0%, rgba(233, 213, 255, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #faf5ff 0%, #f3e8ff 25%, #e9d5ff 50%, #ddd6fe 75%, #c4b5fd 100%)",
    },
  },
  {
    id: "dark-mode",
    name: "Dark Mode",
    description: "Modern dark theme with blue accents",
    colors: {
      background: "hsl(222 84% 5%)",
      foreground: "hsl(210 40% 98%)",
      card: "hsl(222 84% 5%)",
      cardForeground: "hsl(210 40% 98%)",
      primary: "hsl(217 91% 60%)",
      primaryForeground: "hsl(222 84% 5%)",
      secondary: "hsl(217 33% 17%)",
      secondaryForeground: "hsl(210 40% 98%)",
      muted: "hsl(217 33% 17%)",
      mutedForeground: "hsl(215 20% 65%)",
      accent: "hsl(217 33% 17%)",
      accentForeground: "hsl(210 40% 98%)",
      destructive: "hsl(0 63% 31%)",
      destructiveForeground: "hsl(210 40% 98%)",
      border: "hsl(217 33% 17%)",
      input: "hsl(217 33% 17%)",
      ring: "hsl(224 76% 94%)",
      gradientPrimary:
        "linear-gradient(135deg, #3b82f6 0%, #1d4ed8 50%, #1e40af 100%)",
      gradientSecondary:
        "linear-gradient(135deg, #1e293b 0%, #334155 50%, #475569 100%)",
      gradientSuccess: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
      gradientWarning: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      gradientDanger: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
      gradientCard:
        "linear-gradient(135deg, rgba(30, 41, 59, 0.8) 0%, rgba(51, 65, 85, 0.6) 100%)",
      bodyBackground:
        "linear-gradient(135deg, #0f172a 0%, #1e293b 25%, #334155 50%, #475569 75%, #64748b 100%)",
    },
  },
];

interface ThemeContextType {
  currentTheme: Theme;
  setTheme: (themeId: string) => void;
  availableThemes: Theme[];
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
};

interface ThemeProviderProps {
  children: React.ReactNode;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children }) => {
  const [currentTheme, setCurrentTheme] = useState<Theme>(themes[0]); // Default to light yellow

  useEffect(() => {
    // Load saved theme from localStorage
    const savedThemeId = localStorage.getItem("selected-theme");
    if (savedThemeId) {
      const savedTheme = themes.find((theme) => theme.id === savedThemeId);
      if (savedTheme) {
        setCurrentTheme(savedTheme);
        applyTheme(savedTheme);
      }
    } else {
      // Apply default theme
      applyTheme(currentTheme);
    }
  }, []);

  const applyTheme = (theme: Theme) => {
    const root = document.documentElement;

    // Apply CSS custom properties
    root.style.setProperty("--color-background", theme.colors.background);
    root.style.setProperty("--color-foreground", theme.colors.foreground);
    root.style.setProperty("--color-card", theme.colors.card);
    root.style.setProperty(
      "--color-card-foreground",
      theme.colors.cardForeground,
    );
    root.style.setProperty("--color-primary", theme.colors.primary);
    root.style.setProperty(
      "--color-primary-foreground",
      theme.colors.primaryForeground,
    );
    root.style.setProperty("--color-secondary", theme.colors.secondary);
    root.style.setProperty(
      "--color-secondary-foreground",
      theme.colors.secondaryForeground,
    );
    root.style.setProperty("--color-muted", theme.colors.muted);
    root.style.setProperty(
      "--color-muted-foreground",
      theme.colors.mutedForeground,
    );
    root.style.setProperty("--color-accent", theme.colors.accent);
    root.style.setProperty(
      "--color-accent-foreground",
      theme.colors.accentForeground,
    );
    root.style.setProperty("--color-destructive", theme.colors.destructive);
    root.style.setProperty(
      "--color-destructive-foreground",
      theme.colors.destructiveForeground,
    );
    root.style.setProperty("--color-border", theme.colors.border);
    root.style.setProperty("--color-input", theme.colors.input);
    root.style.setProperty("--color-ring", theme.colors.ring);

    // Apply gradients
    root.style.setProperty("--gradient-primary", theme.colors.gradientPrimary);
    root.style.setProperty(
      "--gradient-secondary",
      theme.colors.gradientSecondary,
    );
    root.style.setProperty("--gradient-success", theme.colors.gradientSuccess);
    root.style.setProperty("--gradient-warning", theme.colors.gradientWarning);
    root.style.setProperty("--gradient-danger", theme.colors.gradientDanger);
    root.style.setProperty("--gradient-card", theme.colors.gradientCard);

    // Apply body background
    document.body.style.background = theme.colors.bodyBackground;
    document.body.style.backgroundAttachment = "fixed";
  };

  const setTheme = (themeId: string) => {
    const theme = themes.find((t) => t.id === themeId);
    if (theme) {
      setCurrentTheme(theme);
      applyTheme(theme);
      localStorage.setItem("selected-theme", themeId);
    }
  };

  return (
    <ThemeContext.Provider
      value={{
        currentTheme,
        setTheme,
        availableThemes: themes,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};
