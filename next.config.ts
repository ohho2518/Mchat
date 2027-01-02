import type { NextConfig } from 'next'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require('./package.json') as { version: string }

const isDev = process.env.NODE_ENV !== 'production'

const csp = [
  "default-src 'self'",
  // Next.js needs 'unsafe-inline'; Omise.js loaded from CDN; 'unsafe-eval' for dev HMR only
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://static.omise.co`,
  // Tailwind + Google Fonts CSS
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Google Fonts files
  "font-src 'self' https://fonts.gstatic.com",
  // blob: for resized slip images before OCR upload
  "img-src 'self' data: blob:",
  // Omise API + WebSocket
  "connect-src 'self' https://api.omise.co https://vault.omise.co wss://ws.omise.co",
  // Omise 3DS redirect iframe
  "frame-src https://secure.omise.co",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ')

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control',  value: 'on' },
  { key: 'X-Frame-Options',          value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options',   value: 'nosniff' },
  { key: 'Referrer-Policy',          value: 'strict-origin-when-cross-origin' },
  // camera=() — file input camera doesn't need getUserMedia permission
  // microphone=(self) — Web Speech API for voice input
  { key: 'Permissions-Policy',       value: 'camera=(), microphone=(self), geolocation=()' },
  { key: 'Content-Security-Policy',  value: csp },
]

// Next โหลดไฟล์นี้หลายครั้งตอน build ต้องได้เวลาเดียวกัน ไม่งั้นหน้าเว็บกับเซิร์ฟเวอร์แสดงเวลาไม่ตรงกัน
const buildTime = (process.env.MCHAT_BUILD_TIME ??= new Date().toISOString())

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_BUILD_TIME:  buildTime,
  },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }]
  },
}

export default nextConfig
