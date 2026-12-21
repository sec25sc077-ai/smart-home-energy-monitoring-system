/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        void: "#050B18",
        deep: "#0B1426",
        panel: "#101F38",
        electric: "#1677FF",
        cyan: "#00CFFF",
        ice: "#73BFFF",
        ok: "#22C55E",
        warn: "#F59E0B",
        crit: "#EF4444",
        paper: "#F8FAFC",
        muted: "#94A3B8",
      },
      fontFamily: {
        display: ["Sora", "Inter", "system-ui", "sans-serif"],
        body: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "0 0 30px -8px rgba(22, 119, 255, 0.55)",
        cyan: "0 0 26px -8px rgba(0, 207, 255, 0.5)",
        panel: "0 24px 60px -30px rgba(0, 0, 0, 0.85)",
        inset: "inset 0 1px 0 0 rgba(248, 250, 252, 0.05)",
      },
      backgroundImage: {
        grid: "linear-gradient(rgba(115,191,255,0.055) 1px, transparent 1px), linear-gradient(90deg, rgba(115,191,255,0.055) 1px, transparent 1px)",
        "hero-glow": "radial-gradient(900px 420px at 75% 10%, rgba(22,119,255,0.28), transparent 65%), radial-gradient(700px 380px at 10% 90%, rgba(0,207,255,0.14), transparent 70%)",
        "card-sheen": "linear-gradient(150deg, rgba(115,191,255,0.09), transparent 42%)",
      },
      backgroundSize: {
        grid: "42px 42px",
      },
      keyframes: {
        float: { "0%, 100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-7px)" } },
        pulseGlow: {
          "0%, 100%": { opacity: "0.55" },
          "50%": { opacity: "1" },
        },
        flow: { to: { strokeDashoffset: "-48" } },
        fadeUp: { from: { opacity: "0", transform: "translateY(10px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        shimmer: { "0%": { backgroundPosition: "-500px 0" }, "100%": { backgroundPosition: "500px 0" } },
        spinSlow: { to: { transform: "rotate(360deg)" } },
      },
      animation: {
        float: "float 6s ease-in-out infinite",
        pulseGlow: "pulseGlow 2.8s ease-in-out infinite",
        flow: "flow 1.2s linear infinite",
        fadeUp: "fadeUp 0.45s ease-out both",
        shimmer: "shimmer 1.6s linear infinite",
        spinSlow: "spinSlow 18s linear infinite",
      },
    },
  },
  plugins: [],
};
