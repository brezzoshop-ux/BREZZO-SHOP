/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.brezzoshop.com.br' }],
  },
  poweredByHeader: false,
  // Arquivos SQL usados pela tela /admin/instalar
  outputFileTracingIncludes: { '/api/admin/instalar': ['./db/*.sql'] },
  // Planilhas de fornecedor enviadas pelo painel (server actions)
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
};

export default nextConfig;
