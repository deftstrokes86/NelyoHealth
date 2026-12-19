/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/schedule",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          // Preserve origin proof for the same-origin native sign-out POST.
          { key: "Referrer-Policy", value: "same-origin" }
        ]
      },
      {
        source: "/sign-in",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" }
        ]
      }
    ];
  }
};

export default nextConfig;
