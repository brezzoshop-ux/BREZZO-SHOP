/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.brezzoshop.com.br' }],
  },
  poweredByHeader: false,
};

export default nextConfig;
