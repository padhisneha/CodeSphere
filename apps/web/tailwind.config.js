/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
  "./src/app/**/*.{ts,tsx}",
  "./src/components/**/*.{ts,tsx}",
  "./src/lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        mono: ["'JetBrains Mono'", "monospace"],
        sans: ["'IBM Plex Sans'", "sans-serif"],
      },
      colors: {
        bg: {
          primary: "#0d0d0f",
          secondary: "#141417",
          tertiary: "#1c1c21",
          border: "#2a2a32",
        },
        accent: {
          purple: "#7c6af7",
          "purple-dim": "#4e45b0",
          cyan: "#22d3ee",
          green: "#4ade80",
          amber: "#fbbf24",
          red: "#f87171",
        },
        text: {
          primary: "#e8e8f0",
          secondary: "#9999aa",
          muted: "#555566",
        },
      },
      animation: {
        "pulse-slow": "pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "fade-in": "fadeIn 0.4s ease-out forwards",
        "slide-up": "slideUp 0.4s ease-out forwards",
      },
      keyframes: {
        fadeIn: { from: { opacity: "0" }, to: { opacity: "1" } },
        slideUp: {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
    },
  },
  plugins: [],
};
