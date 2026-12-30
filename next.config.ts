import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

/** Content hash for a stable-URL file in `public/`, so the SW refetches it only when it changes. */
function publicFileRevision(url: string): string {
  const contents = readFileSync(join(process.cwd(), "public", url));
  return createHash("sha256").update(contents).digest("hex").slice(0, 16);
}

const STABLE_PUBLIC_FILES = [
  "/worklets/pitch-processor.js",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch-icon.png",
];

// The prerendered "/" HTML references hashed chunks from this build, so it must be
// refetched on every build; otherwise a cached old page would point at deleted chunks.
const buildRevision = randomUUID();

// Static export: the app is 100% client-side, so the build is plain files that any
// HTTPS static host can serve (no server functions, no SSR at request time).
const nextConfig: NextConfig = {
  output: "export",
};

export default withSerwistInit({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  additionalPrecacheEntries: [
    { url: "/", revision: buildRevision },
    ...STABLE_PUBLIC_FILES.map((url) => ({
      url,
      revision: publicFileRevision(url),
    })),
  ],
})(nextConfig);
