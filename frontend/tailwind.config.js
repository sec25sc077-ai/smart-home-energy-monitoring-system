/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        void: "#050807",
        ink: "#07140F",
        panel: "#0A1B14",
        neon: "#39FF88",
        emerald: "#00C878",
        moss: "#164A36",
        paper: "#E8F5ED",
        mist: "#81938A",
        amber: "#FFB020",
        danger: "#FF4D5A",
      },
      fontFamily: {
        display: ["Sora", "Inter", "system-ui", "sans-serif"],
        body: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        glow: "0 0 24px -6px rgba(57, 255, 136, 0.45)",
        panel: "0 20px 60px -30px rgba(0, 0, 0, 0.9)",
        inset: "inset 0 1px 0 0 rgba(232, 245, 237, 0.04)",
      },
      backgroundImage: {
        grid: "linear-gradient(rgba(57,255,136,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(57,255,136,0.05) 1px, transparent 1px)",
        "radial-fade": "radial-gradient(circle at 50% 0%, rgba(0,200,120,0.16), transparent 60%)",
      },
      backgroundSize: {
        grid: "44px 44px",
      },
      keyframes: {
        scan: {
          "0%": { transform: "translateY(-100%)", opacity: "0" },
          "15%": { opacity: "0.55" },
          "100%": { transform: "translateY(1400%)", opacity: "0" },
        },
        dash: {
          to: { strokeDashoffset: "-120" },
        },
        pulseRing: {
          "0%": { transform: "scale(0.9)", opacity: "0.5" },
          "70%": { transform: "scale(1.5)", opacity: "0" },
          "100%": { opacity: "0" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-500px 0" },
          "100%": { backgroundPosition: "500px 0" },
        },
      },
      animation: {
        scan: "scan 5s linear infinite",
        dash: "dash 3s linear infinite",
        pulseRing: "pulseRing 2.4s ease-out infinite",
        float: "float 6s ease-in-out infinite",
        shimmer: "shimmer 1.6s linear infinite",
      },
    },
  },
  plugins: [],
};
